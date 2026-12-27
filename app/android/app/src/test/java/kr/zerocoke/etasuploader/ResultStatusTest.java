package kr.zerocoke.etasuploader;

import org.json.JSONObject;
import org.junit.Test;
import static org.junit.Assert.*;

public class ResultStatusTest {
    private static final String ID = "bb7db740-65d6-499e-b117-feab10cb06da";

    private ResultStatus determine(String mode, String state) throws Exception {
        JSONObject item = new JSONObject().put("id", ID).put("mode", mode).put("state", state);
        return ResultStatus.response(200, ID, item);
    }

    @Test
    public void onlyFinalTransmissionsCanNotify() throws Exception {
        assertEquals(ResultStatus.SUCCESS, determine("TRANSMIT", "SUCCESS"));
        assertEquals(ResultStatus.FAILURE, determine("TRANSMIT", "FAILED"));
        assertEquals(ResultStatus.FAILURE, determine("TRANSMIT", "STALLED"));
        assertEquals(ResultStatus.WAIT, determine("TRANSMIT", "PROCESSING"));
        assertEquals(ResultStatus.IGNORE, determine("TRANSMIT", "READY_TO_TRANSMIT"));
        assertEquals(ResultStatus.IGNORE, determine("VALIDATE_ONLY", "SUCCESS"));
        assertEquals(ResultStatus.IGNORE, determine("VALIDATE_ONLY", "FAILED"));
        assertEquals(ResultStatus.IGNORE, ResultStatus.response(200, ID,
            new JSONObject().put("id", "other").put("mode", "TRANSMIT").put("state", "SUCCESS")));
        assertEquals(ResultStatus.IGNORE, ResultStatus.response(200, ID, new JSONObject()));
    }

    @Test
    public void exactNotificationText() {
        assertEquals("✅ 공단 제출 완료", ResultStatus.SUCCESS.title);
        assertEquals("공단에 제출이 완료되었어요.\n업로드 내역을 확인해보세요.", ResultStatus.SUCCESS.body);
        assertEquals("❌ 공단 제출 실패", ResultStatus.FAILURE.title);
        assertEquals("공단 제출에 실패했어요.\n실패 내역을 확인해주세요.", ResultStatus.FAILURE.body);
    }

    @Test
    public void retryOnlyRecoverableResponses() {
        for (int code : new int[] {408, 429, 500, 503}) assertEquals(ResultStatus.WAIT, ResultStatus.response(code, ID, null));
        for (int code : new int[] {301, 302, 404}) assertEquals(ResultStatus.IGNORE, ResultStatus.response(code, ID, null));
        for (int code : new int[] {401, 403}) assertEquals(ResultStatus.REVOKED, ResultStatus.response(code, ID, null));
        assertEquals(ResultStatus.CONSENT, ResultStatus.response(428, ID, null));
    }

    @Test
    public void requireHttpsAndSafeIdSegments() {
        assertEquals("https://example.org:9443/base", ResultStatus.server("https://example.org:9443/base/"));
        for (String url : new String[] {null, "http://example.org", "https://a@b", "https://host/?q", "https://x/#s", "//x"}) {
            assertThrows(IllegalArgumentException.class, () -> ResultStatus.server(url));
        }
        assertTrue(ResultStatus.validPush(ID, "success"));
        assertTrue(ResultStatus.validPush("a123_4", "failure"));
        assertFalse(ResultStatus.validPush(ID, null));
        assertFalse(ResultStatus.validPush(ID, "pending"));
        for (String id : new String[] {null, "", ".", "../abc", "x?y", "a%2fb", "a/b", "abc\n", "x".repeat(129)}) {
            assertFalse(ResultStatus.validPush(id, "success"));
        }
    }
}
