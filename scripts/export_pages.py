"""从运行中的课程后端导出 GitHub Pages 地图查询快照。"""
import argparse
from concurrent.futures import ThreadPoolExecutor
import gzip
import json
from pathlib import Path
from urllib.request import urlopen


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('output', type=Path)
    parser.add_argument('--api', default='http://127.0.0.1:8080/api')
    args = parser.parse_args()
    if not (args.output/"index.html").is_file():
        parser.error("请先使用 Node.js 22.12+ 完成 Pages 前端构建")
    years = range(2015, 2025)
    paths = [f'years/{year}' for year in years]
    paths += [f'changes/{base}/{year}' for base in years for year in years]

    def export(path):
        with urlopen(f'{args.api}/{path}', timeout=90) as response:
            raw = response.read()
        result = json.loads(raw)
        if path.startswith('history/'):
            if len(result['eceDsm']) != len(result['gradeCodes']) or not result['gradeCodes']:
                raise ValueError(f'网格历史不完整：{path}')
        elif result['year'] != int(path.split('/')[-1]) or not result['stats'] or not result['gradeCodes']:
            raise ValueError(f'快照不完整：{path}')
        if path.startswith('changes/') and len(result['transitionCodes']) != len(result['gradeCodes']):
            raise ValueError(f'两年等级组合不完整：{path}')
        dest = args.output/'snapshots'/(path+'.json.gz')
        dest.parent.mkdir(parents=True, exist_ok=True)
        dest.write_bytes(gzip.compress(raw, compresslevel=6, mtime=0))
        return result.get('bandCount')

    band_count = export('history/0')
    paths += [f'history/{band}' for band in range(1, band_count)]
    with ThreadPoolExecutor(max_workers=3) as workers:
        list(workers.map(export, paths))
    print(f'已导出 {len(years)} 份年度图、{len(years)**2} 份比较图和 {band_count} 份网格历史。')


if __name__ == '__main__':
    main()
