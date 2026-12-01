package cn.edu.demo.salinity;

import java.math.BigDecimal;
import java.util.List;
import java.util.function.Consumer;

import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

@Repository
class SalinityRepository {
    private static final String RECORD_FIELDS = """
            u.unit_id, u.area_ha, r.grade AS remote_grade, r.ece_dsm,
            o.unit_id IS NOT NULL AS overridden, o.grade AS override_grade
            """;
    private static final String RECORD_JOINS = """
            FROM spatial_unit u
            LEFT JOIN remote_record r ON r.unit_id = u.unit_id AND r.record_year = :year
            LEFT JOIN record_override o ON o.unit_id = u.unit_id AND o.record_year = :year
            """;
    private final JdbcClient jdbc;

    SalinityRepository(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    record Grid(String gridKey, int columns, int rows) {}
    record Cell(int index, BigDecimal areaHa, int effectiveGrade, int baselineGrade, boolean overridden) {}
    record HistoryCell(int index, int year, BigDecimal eceDsm, int grade, boolean overridden) {}
    record RecordDetail(String unitId, BigDecimal areaHa, Grade grade, BigDecimal eceDsm,
                        String sourceType, boolean overridden, Grade originalGrade) {}

    Grid getGrid() {
        return jdbc.sql("SELECT grid_key, columns_count, rows_count FROM region_grid WHERE region_id = 1")
                .query((rs, i) -> new Grid(rs.getString(1), rs.getInt(2), rs.getInt(3))).single();
    }

    void scanHistory(int start, int end, int firstYear, int lastYear, Consumer<HistoryCell> consumer) {
        // 固定十个年份，原始缺测、人工补录和隐藏记录都占用各自的年份位置。
        jdbc.sql("""
                WITH RECURSIVE years(yr) AS (
                    SELECT CAST(:firstYear AS SIGNED) UNION ALL SELECT yr + 1 FROM years WHERE yr < :lastYear
                )
                SELECT u.grid_index, y.yr, r.ece_dsm,
                       COALESCE(IF(o.unit_id IS NULL, r.grade, o.grade), 6) AS effective_grade,
                       o.unit_id IS NOT NULL AS overridden
                FROM spatial_unit u CROSS JOIN years y
                LEFT JOIN remote_record r ON r.unit_id = u.unit_id AND r.record_year = y.yr
                LEFT JOIN record_override o ON o.unit_id = u.unit_id AND o.record_year = y.yr
                WHERE u.grid_index >= :start AND u.grid_index < :end
                """).param("firstYear", firstYear).param("lastYear", lastYear)
                .param("start", start).param("end", end).query(rs -> {
                    consumer.accept(new HistoryCell(rs.getInt("grid_index"), rs.getInt("yr"),
                            rs.getBigDecimal("ece_dsm"), rs.getInt("effective_grade"), rs.getBoolean("overridden")));
                });
    }

    void scanCells(int year, Integer baseline, Consumer<Cell> consumer) {
        String columns = """
                SELECT u.grid_index, u.area_ha,
                COALESCE(IF(o.unit_id IS NULL, r.grade, o.grade), 6) AS effective_grade
                """;
        String sql = baseline == null
                ? columns + ", 6 AS baseline_grade, o.unit_id IS NOT NULL AS overridden " + RECORD_JOINS
                : columns + """
                  , COALESCE(IF(bo.unit_id IS NULL, br.grade, bo.grade), 6) AS baseline_grade,
                  (o.unit_id IS NOT NULL OR bo.unit_id IS NOT NULL) AS overridden
                  """ + RECORD_JOINS + """
                  LEFT JOIN remote_record br ON br.unit_id = u.unit_id AND br.record_year = :baseline
                  LEFT JOIN record_override bo ON bo.unit_id = u.unit_id AND bo.record_year = :baseline
                  """;
        JdbcClient.StatementSpec statement = jdbc.sql(sql).param("year", year);
        if (baseline != null) statement.param("baseline", baseline);
        statement.query(rs -> {
            consumer.accept(new Cell(rs.getInt("grid_index"), rs.getBigDecimal("area_ha"),
                    rs.getInt("effective_grade"), rs.getInt("baseline_grade"), rs.getBoolean("overridden")));
        });
    }

    private RecordDetail readRecord(java.sql.ResultSet rs, int rowNumber) throws java.sql.SQLException {
        Integer remote = rs.getObject("remote_grade", Integer.class);
        Integer override = rs.getObject("override_grade", Integer.class);
        boolean overridden = rs.getBoolean("overridden");
        Grade grade = Grade.fromCode(overridden ? override : remote);
        String source = overridden ? (override == null ? "HIDDEN" : "MANUAL") : (remote == null ? null : "REMOTE");
        return new RecordDetail(rs.getString("unit_id"), rs.getBigDecimal("area_ha"), grade, rs.getBigDecimal("ece_dsm"),
                source, overridden, Grade.fromCode(remote));
    }

    RecordDetail findRecord(int year, String unitId) {
        return jdbc.sql("SELECT " + RECORD_FIELDS + RECORD_JOINS + " WHERE u.unit_id = :unitId")
                .param("year", year).param("unitId", unitId).query(this::readRecord).optional().orElse(null);
    }

    int countMatching(String prefix) {
        return jdbc.sql("SELECT COUNT(*) FROM spatial_unit WHERE unit_id LIKE :prefix")
                .param("prefix", prefix + "%").query(Integer.class).single();
    }

    List<RecordDetail> findPage(int year, String prefix, int offset, int limit) {
        return jdbc.sql("SELECT " + RECORD_FIELDS + RECORD_JOINS + """
                WHERE u.unit_id LIKE :prefix ORDER BY u.unit_id LIMIT :limit OFFSET :offset
                """)
                .param("year", year).param("prefix", prefix + "%").param("offset", offset).param("limit", limit)
                .query(this::readRecord).list();
    }

    boolean createOverride(int year, RecordDetail previous, Grade grade) {
        // 已隐藏的原始记录可以补回，条件写入防止覆盖刚由其他请求新增的等级。
        if (previous.originalGrade() != Grade.MISSING) {
            String hidden = " WHERE record_year = :year AND unit_id = :unitId AND grade IS NULL";
            if (grade == previous.originalGrade()) {
                return jdbc.sql("DELETE FROM record_override" + hidden)
                        .param("year", year).param("unitId", previous.unitId()).update() == 1;
            }
            return jdbc.sql("UPDATE record_override SET grade = :grade" + hidden)
                    .param("year", year).param("unitId", previous.unitId()).param("grade", grade.code)
                    .update() == 1;
        }
        jdbc.sql("""
                INSERT INTO record_override (record_year, unit_id, grade) VALUES (:year, :unitId, :grade)
                """)
                .param("year", year).param("unitId", previous.unitId()).param("grade", grade.code).update();
        return true;
    }

    void saveOverride(int year, String unitId, Integer grade) {
        jdbc.sql("""
                INSERT INTO record_override (record_year, unit_id, grade)
                VALUES (:year, :unitId, :grade)
                ON DUPLICATE KEY UPDATE grade = :grade
                """)
                .param("year", year).param("unitId", unitId).param("grade", grade, java.sql.Types.TINYINT).update();
    }

    void restore(int year, String unitId) {
        jdbc.sql("DELETE FROM record_override WHERE record_year = :year AND unit_id = :unitId")
                .param("year", year).param("unitId", unitId).update();
    }
}
