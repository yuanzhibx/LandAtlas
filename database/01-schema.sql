CREATE DATABASE IF NOT EXISTS salinity_shandong_v2
  CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;
USE salinity_shandong_v2;

CREATE TABLE IF NOT EXISTS region_grid (
    region_id TINYINT PRIMARY KEY,
    grid_key VARCHAR(40) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    columns_count SMALLINT UNSIGNED NOT NULL,
    rows_count SMALLINT UNSIGNED NOT NULL,
    CONSTRAINT chk_grid_descriptor CHECK (region_id = 1 AND columns_count > 0 AND rows_count > 0)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS spatial_unit (
    unit_id CHAR(11) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
    grid_index INT UNSIGNED NOT NULL UNIQUE,
    area_ha DECIMAL(12, 4) NOT NULL,
    CONSTRAINT chk_unit_area CHECK (area_ha > 0)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS remote_record (
    unit_id CHAR(11) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    record_year SMALLINT UNSIGNED NOT NULL,
    grade TINYINT UNSIGNED NOT NULL,
    ece_dsm DECIMAL(12, 3) NOT NULL,
    PRIMARY KEY (record_year, unit_id),
    CONSTRAINT fk_remote_unit FOREIGN KEY (unit_id) REFERENCES spatial_unit (unit_id),
    CONSTRAINT chk_remote_year CHECK (record_year BETWEEN 2015 AND 2024),
    CONSTRAINT chk_remote_grade CHECK (grade BETWEEN 1 AND 5),
    CONSTRAINT chk_remote_ece CHECK (ece_dsm >= 0)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS record_override (
    unit_id CHAR(11) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    record_year SMALLINT UNSIGNED NOT NULL,
    grade TINYINT UNSIGNED NULL,
    PRIMARY KEY (record_year, unit_id),
    CONSTRAINT fk_override_unit FOREIGN KEY (unit_id) REFERENCES spatial_unit (unit_id),
    CONSTRAINT chk_override_year CHECK (record_year BETWEEN 2015 AND 2024),
    CONSTRAINT chk_override_grade CHECK (grade BETWEEN 1 AND 5)
) ENGINE=InnoDB;
