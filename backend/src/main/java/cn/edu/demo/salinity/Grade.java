package cn.edu.demo.salinity;

import java.util.Arrays;

import org.springframework.http.HttpStatus;
import org.springframework.web.server.ResponseStatusException;

enum Grade {
    NONE(1, "无盐渍化", "#508677"),
    VERY_LIGHT(2, "微度", "#b6bd6a"),
    LIGHT(3, "轻度", "#db9a54"),
    MODERATE(4, "中度", "#b85c59"),
    SEVERE(5, "重度", "#80374a"),
    MISSING(6, "暂无数据", "#a8adb3");

    final int code;
    final String label;
    final String color;

    Grade(int code, String label, String color) {
        this.code = code;
        this.label = label;
        this.color = color;
    }

    static Grade fromCode(Integer code) {
        return code == null ? MISSING : values()[code - 1];
    }

    static Grade requireRecorded(String code) {
        return Arrays.stream(values())
                .filter(grade -> grade != MISSING && grade.name().equals(code))
                .findFirst()
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.BAD_REQUEST, "请选择有效的盐渍化等级"));
    }
}
