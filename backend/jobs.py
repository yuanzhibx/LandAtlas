"""逐年串行调度，每次运行保留独立输入、来源和验收记录。"""

import json
import re
import time
import uuid
from concurrent.futures import ThreadPoolExecutor
from threading import Event, RLock
from typing import Literal

from . import engine, gangcheng
from .schema import Issue, Model, Plan, check_labels, grid, require

FINAL = {"成功", "失败", "已取消"}


def message(exc):
    if isinstance(exc, Issue):
        return str(exc)
    msg = str(exc).lower()
    for terms, desc in [
        (
            [
                "not registered",
                "not been used",
                "disabled",
                "not enabled",
                "service_disabled",
            ],
            "请启用 Earth Engine API 并完成项目注册。",
        ),
        (
            ["invalid_grant", "unauthenticated", "credential", "401", "token expired"],
            "Google 授权失效，请重新授权。",
        ),
        (
            ["429", "quota", "rate limit", "too many", "resource_exhausted"],
            "达到配额限制，稍后重试或缩小区域。",
        ),
        (
            ["403", "permission", "forbidden", "not found", "denied"],
            "没有访问权限或资产不存在，请检查项目 ID、账号和资产路径。",
        ),
        (
            [
                "timeout",
                "timed out",
                "connection",
                "network",
                "resolve",
                "ssl",
                "proxy",
                "socket",
                "transport",
            ],
            "网络异常或计算超时，请检查网络并重试。",
        ),
        (
            ["memory", "too large", "size limit"],
            "云端内存或请求大小超限，请缩小区域或减少样本。",
        ),
        (
            ["training data", "classifier", "only one class"],
            "训练失败，请补充各类有效样本。",
        ),
    ]:
        if any(term in msg for term in terms):
            return desc
    return "云端请求失败，请核对数据集、投影与任务参数，稍后重试。"


class Task(Model):
    plan: Plan
    year: int
    stage: Literal["preview", "validate", "test", "export"]
    parent: str = ""
    confirmed: bool = False


def selected(plan, year):
    p = next((p for p in plan.periods if p.year == year), None)
    require(p, "未找到任务年份。")
    return p


def signature(plan, year, stage):
    p = selected(plan, year)
    # 按阶段选取影响结果的输入。更换模型可沿用影像预览，修改测试样本可沿用训练与验证结果。
    keys = {
        "area": plan.area,
        "epsg": plan.epsg,
        "scale": plan.scale,
        "period": p.model_dump(mode="json"),
    }
    if stage == "preview":
        for k in ["algorithm", "trees", "seed", "leaves", "cost"]:
            keys["period"].pop(k)
    else:
        keys["classes"] = [c.model_dump() for c in plan.classes]
        keys["samples"] = [
            s.model_dump()
            for s in plan.samples
            if s.year == year and (stage != "validate" or s.role != "test")
        ]
    return keys


class Jobs:
    def __init__(self, root):
        self.root = root
        root.mkdir(mode=0o700, parents=True, exist_ok=True)
        self.lock = RLock()
        self.pool = ThreadPoolExecutor(max_workers=1)
        self.running = {}
        for f in root.glob("*.json"):
            job = json.loads(f.read_text())
            if job["state"] not in FINAL:
                self.update(job, state="失败", detail="本机服务曾中断，可重试。")

    def update(self, job, **changes):
        with self.lock:
            job.update(changes)
            f = self.root / (job["id"] + ".json")
            # 先写临时文件再整体替换，避免前端轮询时读到只写了一半的任务记录。
            tmp = f.with_suffix(".tmp")
            tmp.write_text(json.dumps(job, ensure_ascii=False, allow_nan=False))
            tmp.replace(f)

    def get(self, key):
        require(
            re.fullmatch("[a-f0-9]{32}", key)
            and (self.root / (key + ".json")).is_file(),
            "本机未找到任务，请重新提交。",
        )
        return json.loads((self.root / (key + ".json")).read_text())

    def submit(self, t, project, retry=None):
        require(t.confirmed, "请先确认任务范围。")
        region = gangcheng.PROJECTS.get(project)
        g = gangcheng.check_plan(t.plan, region) if region else grid(t.plan)
        selected(t.plan, t.year)
        source = {}
        if t.stage != "preview":
            prev = self.get(t.parent)
            needed = {"validate": "preview", "test": "validate", "export": "test"}[
                t.stage
            ]
            require(
                prev["project"] == project
                and prev["stage"] == needed
                and prev["state"] == "成功"
                and prev["year"] == t.year,
                "请先完成本年度的上一步。",
            )
            # 以上一步依赖的参数为准。例如从预览进入验证时，允许新增训练样本。
            require(
                signature(Plan.model_validate(prev["plan"]), t.year, needed)
                == signature(t.plan, t.year, needed),
                "年份、样本、参数或网格已改变，请重新运行相应步骤。",
            )
            source = prev["result"]
        job = dict(
            id=retry or uuid.uuid4().hex,
            project=project,
            grid=g,
            created=int(time.time()),
            state="排队",
            detail="",
            result=source,
            **t.model_dump(mode="json"),
        )
        with self.lock:
            require(job["id"] not in self.running, "任务已在执行。")
            flag = Event()
            self.running[job["id"]] = flag
            self.update(job)
        # 本机预览只核对本机文件头，在当前请求线程读取，不排在整区分类或 GEE 任务后面。
        # 训练、测试与输出仍逐年串行，保持独立测试地块的检查顺序。
        if region and t.stage == "preview":
            self.execute(job, t, flag)
        else:
            self.pool.submit(self.execute, job, t, flag)
        return job["id"]

    def cancel(self, key):
        with self.lock:
            require(key in self.running, "任务已结束。")
            self.running[key].set()

    def execute(self, job, t, flag):
        key = job["id"]
        plan = t.plan
        g = job["grid"]
        p = selected(plan, t.year)
        result = dict(job["result"])

        def progress(state, detail=""):
            require(not flag.is_set(), "用户取消")
            self.update(job, state=state, detail=detail)

        try:
            progress("运行")
            region = gangcheng.PROJECTS.get(job["project"])
            # 莱芜本机课堂可反复演示同一套点，当前批次仍检查分组、空间重叠和有效像元。
            spent = []
            if t.stage == "test" and region != "laiwu":
                for f in self.root.glob("*.json"):
                    old = json.loads(f.read_text())
                    if (
                        old["year"] == t.year
                        and gangcheng.PROJECTS.get(old["project"]) == region
                        and old["stage"] in ("validate", "test")
                        and old["state"] == "成功"
                    ):
                        spent.extend(
                            s
                            for s in old["plan"]["samples"]
                            if s["year"] == t.year
                            and (old["stage"] == "test" or s["role"] != "test")
                        )
            if region:
                result = gangcheng.execute(t, g, p, result, key, self.root, progress, spent, region)
                if region == "laiwu" and t.stage == "test":
                    result["test"]["classroom"] = True
            elif t.stage == "preview":
                items = engine.scenes(plan, p)
                image, count = engine.composite(plan, p, g, items)
                result.update(
                    items=items,
                    product=engine.product(p),
                    bands=engine.BANDS + p.features,
                    coverage=engine.coverage(plan, g, image, count),
                    preview=key,
                )
            elif t.stage in ("validate", "test"):
                labels = check_labels(plan, t.year, g, t.stage, spent)
                report, _ = engine.evaluate(
                    plan, p, g, result["items"], labels, t.stage == "test"
                )
                result[t.stage] = dict(**report, task=key)
            else:
                labels = check_labels(plan, t.year, g, "test")
                img, _ = engine.composite(plan, p, g, result["items"])
                _, _, classified = engine.train(plan, p, g, img, labels, True)
                result["validPixels"] = engine.deliver(
                    classified,
                    g,
                    [c.code for c in plan.classes],
                    self.root / (key + ".tif"),
                    progress,
                    area=plan.area,
                )
                result["maskRule"] = "目标像元中心位于研究区内且云端分类有效"
            with self.lock:
                require(not flag.is_set(), "用户取消")
                self.update(job, state="成功", result=result, detail="")
        except Exception as e:
            detail = message(e)
            if job["project"] in gangcheng.PROJECTS and not isinstance(e, Issue):
                detail = "本机计算失败，请检查所选区影像、磁盘空间和本地分类依赖。"
            self.update(
                job, state="已取消" if flag.is_set() else "失败", detail=detail
            )
        finally:
            with self.lock:
                self.running.pop(key, None)
