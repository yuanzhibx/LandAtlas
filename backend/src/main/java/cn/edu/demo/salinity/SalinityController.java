package cn.edu.demo.salinity;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.Locale;

import org.springframework.dao.DuplicateKeyException;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;

@RestController
@RequestMapping("/api")
class SalinityController {
    private static final int FIRST_YEAR = 2015;
    private static final int LAST_YEAR = 2024;
    private static final int PAGE_SIZE = 40;
    private static final int HISTORY_BAND_ROWS = 16;
    private static final List<Level> ANNUAL_LEVELS = Arrays.stream(Grade.values())
            .map(grade -> new Level(grade.code, grade.name(), grade.label, grade.color, 1)).toList();
    private static final List<Level> CHANGE_LEVELS = List.of(
            new Level(1, "DECREASED", "等级下降", "#137e75", 1),
            new Level(2, "INCREASED", "等级上升", "#b23e32", 1),
            new Level(3, "UNCHANGED", "等级不变", "#dcded3", 0.28),
            new Level(4, "UNAVAILABLE", "无法比较", "#747b84", 0.66)
    );
    private final SalinityRepository repository;

    SalinityController(SalinityRepository repository) {
        this.repository = repository;
    }

    record Level(int code, String grade, String label, String color, double mapOpacity) {}
    record AreaStat(int code, String grade, String label, String color, double mapOpacity,
                    BigDecimal areaHa, BigDecimal percent) {}
    record MapSnapshot(int year, Integer baseline, String gridKey, String gradeCodes, int overrideCount,
                       BigDecimal totalAreaHa, List<AreaStat> stats, String transitionCodes) {}
    record HistoryBand(String gridKey, int startIndex, int rowsPerBand, int bandCount, int firstYear,
                       int lastYear, BigDecimal[] eceDsm, String gradeCodes, List<Integer> overrides) {}
    record PageResult(int page, int pageCount, int total, List<SalinityRepository.RecordDetail> units, List<Level> levels) {}
    record NewRecord(Integer year, String unitId, String grade) {}
    record GradeChange(String grade) {}

    @GetMapping("/years/{year}")
    ResponseEntity<MapSnapshot> annualSnapshot(@PathVariable int year) {
        return noStore(buildSnapshot(year, null));
    }

    @GetMapping("/changes/{baseline}/{year}")
    ResponseEntity<MapSnapshot> changeSnapshot(@PathVariable int baseline, @PathVariable int year) {
        validateYear(baseline);
        return noStore(buildSnapshot(year, baseline));
    }

    @GetMapping("/history/{band}")
    ResponseEntity<HistoryBand> history(@PathVariable int band) {
        var grid = repository.getGrid();
        int bandCount = (grid.rows() + HISTORY_BAND_ROWS - 1) / HISTORY_BAND_ROWS;
        if (band < 0 || band >= bandCount) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "网格行带超出山东数据范围");
        }
        int start = band * HISTORY_BAND_ROWS * grid.columns();
        int end = Math.min(start + HISTORY_BAND_ROWS * grid.columns(), grid.rows() * grid.columns());
        int yearCount = LAST_YEAR - FIRST_YEAR + 1;
        BigDecimal[] values = new BigDecimal[(end - start) * yearCount];
        char[] grades = new char[values.length];
        Arrays.fill(grades, '0');
        List<Integer> overrides = new ArrayList<>();
        repository.scanHistory(start, end, FIRST_YEAR, LAST_YEAR, cell -> {
            int slot = (cell.index() - start) * yearCount + cell.year() - FIRST_YEAR;
            grades[slot] = (char) ('0' + cell.grade());
            if (cell.grade() != Grade.MISSING.code) values[slot] = cell.eceDsm();
            if (cell.overridden()) overrides.add(slot);
        });
        overrides.sort(Integer::compare);
        return noStore(new HistoryBand(grid.gridKey(), start, HISTORY_BAND_ROWS, bandCount,
                FIRST_YEAR, LAST_YEAR, values, new String(grades), overrides));
    }

    private MapSnapshot buildSnapshot(int year, Integer baseline) {
        validateYear(year);
        SalinityRepository.Grid grid = repository.getGrid();
        List<Level> levels = baseline == null ? ANNUAL_LEVELS : CHANGE_LEVELS;
        char[] codes = new char[grid.columns() * grid.rows()];
        Arrays.fill(codes, '0');
        char[] pairs = baseline == null ? null : new char[codes.length];
        if (pairs != null) Arrays.fill(pairs, '0');
        BigDecimal[] areas = new BigDecimal[levels.size()];
        Arrays.fill(areas, BigDecimal.ZERO);
        int[] overridden = {0};
        // 着色编码和面积占比在同一次数据库扫描中生成。
        repository.scanCells(year, baseline, cell -> {
            int code = baseline == null ? cell.effectiveGrade() : compare(cell);
            codes[cell.index()] = (char) ('0' + code);
            // 两年都有等级时，按基准年五级、当前年五级的顺序编码 1 至 25。
            if (pairs != null && code != 4) {
                pairs[cell.index()] = (char) ('0' + (cell.baselineGrade() - 1) * 5 + cell.effectiveGrade());
            }
            areas[code - 1] = areas[code - 1].add(cell.areaHa());
            if (cell.overridden()) overridden[0]++;
        });
        BigDecimal total = Arrays.stream(areas).reduce(BigDecimal.ZERO, BigDecimal::add);
        List<AreaStat> stats = levels.stream().map(level -> {
            BigDecimal area = areas[level.code() - 1];
            BigDecimal percent = total.signum() == 0 ? BigDecimal.ZERO.setScale(1)
                    : area.movePointRight(2).divide(total, 1, RoundingMode.HALF_UP);
            return new AreaStat(level.code(), level.grade(), level.label(), level.color(), level.mapOpacity(), area, percent);
        }).toList();
        return new MapSnapshot(year, baseline, grid.gridKey(), new String(codes), overridden[0], total, stats,
                pairs == null ? null : new String(pairs));
    }

    private int compare(SalinityRepository.Cell cell) {
        if (cell.effectiveGrade() == Grade.MISSING.code || cell.baselineGrade() == Grade.MISSING.code) return 4;
        if (cell.effectiveGrade() < cell.baselineGrade()) return 1;
        if (cell.effectiveGrade() > cell.baselineGrade()) return 2;
        return 3;
    }

    @GetMapping("/records/{year}")
    ResponseEntity<PageResult> records(@PathVariable int year, @RequestParam(defaultValue = "") String prefix,
                                       @RequestParam(defaultValue = "1") int page) {
        validateYear(year);
        String query = prefix.strip().toUpperCase(Locale.ROOT);
        if (!query.matches("(S[0-9]{0,10})?") || page < 1) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "请输入有效的网格编号前缀和页码");
        }
        int total = repository.countMatching(query);
        int pages = Math.max(1, (total + PAGE_SIZE - 1) / PAGE_SIZE);
        int effectivePage = Math.min(page, pages);
        var records = repository.findPage(year, query, (effectivePage - 1) * PAGE_SIZE, PAGE_SIZE);
        return noStore(new PageResult(effectivePage, pages, total, records, ANNUAL_LEVELS.subList(0, 5)));
    }

    @PostMapping("/records")
    ResponseEntity<Void> create(@RequestBody NewRecord record) {
        var previous = requireUnit(record.year(), record.unitId());
        Grade grade = Grade.requireRecorded(record.grade());
        try {
            if (previous.grade() == Grade.MISSING && repository.createOverride(record.year(), previous, grade)) {
                return ResponseEntity.status(HttpStatus.CREATED).build();
            }
        } catch (DuplicateKeyException ex) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "该网格在这个年份已有记录，请使用修改功能", ex);
        }
        throw new ResponseStatusException(HttpStatus.CONFLICT, "该网格在这个年份已有记录，请使用修改功能");
    }

    @PutMapping("/records/{year}/{unitId}")
    ResponseEntity<Void> update(@PathVariable int year, @PathVariable String unitId, @RequestBody GradeChange change) {
        var previous = requireUnit(year, unitId);
        requireActive(previous);
        Grade grade = Grade.requireRecorded(change.grade());
        if (previous.grade() != grade) writeGrade(year, previous, grade);
        return ResponseEntity.noContent().build();
    }

    @DeleteMapping("/records/{year}/{unitId}")
    ResponseEntity<Void> delete(@PathVariable int year, @PathVariable String unitId) {
        var previous = requireUnit(year, unitId);
        requireActive(previous);
        if (previous.originalGrade() == Grade.MISSING) repository.restore(year, unitId);
        else repository.saveOverride(year, unitId, null);
        return ResponseEntity.noContent().build();
    }

    @DeleteMapping("/records/{year}/{unitId}/override")
    ResponseEntity<Void> restore(@PathVariable int year, @PathVariable String unitId) {
        requireUnit(year, unitId);
        repository.restore(year, unitId);
        return ResponseEntity.noContent().build();
    }

    private void writeGrade(int year, SalinityRepository.RecordDetail previous, Grade grade) {
        if (grade == previous.originalGrade()) repository.restore(year, previous.unitId());
        else repository.saveOverride(year, previous.unitId(), grade.code);
    }

    private void validateYear(Integer year) {
        if (year == null || year < FIRST_YEAR || year > LAST_YEAR) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "年份须为 2015 至 2024 年");
        }
    }

    private SalinityRepository.RecordDetail requireUnit(Integer year, String unitId) {
        validateYear(year);
        var row = unitId != null && unitId.matches("S[0-9]{10}") ? repository.findRecord(year, unitId) : null;
        if (row == null) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "空间单元编号无效");
        return row;
    }

    private void requireActive(SalinityRepository.RecordDetail record) {
        if (record.grade() == Grade.MISSING) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, "该年度记录不存在，请刷新列表");
        }
    }

    private <T> ResponseEntity<T> noStore(T body) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(body);
    }
}
