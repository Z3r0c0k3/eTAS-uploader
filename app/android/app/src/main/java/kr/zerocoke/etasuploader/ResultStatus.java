package kr.zerocoke.etasuploader;

import java.net.URI;
import java.util.regex.Pattern;
import org.json.JSONObject;

enum ResultStatus {
    SUCCESS("✅ 공단 제출 완료", "공단에 제출이 완료되었어요.\n업로드 내역을 확인해보세요."),
    FAILURE("❌ 공단 제출 실패", "공단 제출에 실패했어요.\n실패 내역을 확인해주세요."),
    WAIT, IGNORE, REVOKED, CONSENT;

    final String title;
    final String body;

    ResultStatus() { this(null, null); }

    ResultStatus(String title, String body) {
        this.title = title;
        this.body = body;
    }

    private static final Pattern ID = Pattern.compile("[A-Za-z0-9][A-Za-z0-9_-]{0,127}");

    static boolean validId(String id) {
        return id != null && ID.matcher(id).matches();
    }

    static boolean validPush(String id, String outcome) {
        return validId(id) && ("success".equals(outcome) || "failure".equals(outcome));
    }

    static String server(String value) {
        URI uri = URI.create(value == null ? "" : value);
        if (!"https".equalsIgnoreCase(uri.getScheme()) || uri.getHost() == null ||
            uri.getRawUserInfo() != null || uri.getRawQuery() != null || uri.getRawFragment() != null ||
            uri.getPort() > 65535) {
            throw new IllegalArgumentException("HTTPS server required");
        }
        return uri.toASCIIString().replaceFirst("/+$", "");
    }

    static ResultStatus response(int code, String expectedId, JSONObject item) {
        if (code == 401 || code == 403) return REVOKED;
        if (code == 428) return CONSENT;
        if (code == 408 || code == 429 || code >= 500) return WAIT;
        if (code != 200 || item == null || !validId(expectedId) || !expectedId.equals(item.opt("id")) ||
            !"TRANSMIT".equals(item.opt("mode"))) return IGNORE;
        return switch (item.optString("state")) {
            case "SUCCESS" -> SUCCESS;
            case "FAILED", "STALLED" -> FAILURE;
            case "READY_TO_TRANSMIT", "" -> IGNORE;
            default -> WAIT;
        };
    }
}
