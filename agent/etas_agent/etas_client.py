from __future__ import annotations

import json
import logging
import re
import time
from collections.abc import Callable
from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import urlsplit

from .config import AgentConfig
from .models import TransmissionSummary, UploadResult, ValidationSummary
from .ui import UiAutomationError, launch_shortcut, terminate_processes, wait_for


LOGGER = logging.getLogger(__name__)
ETAS_RESULT_ACTION_HOST = "etas.kotsa.or.kr"
ETAS_RESULT_ACTION_PATH = "/cs/linkapi/open.do"
ETAS_RESULT_FIELDS = (
    "secure_Key",
    "enterp_Code",
    "enterp_Name",
    "req_pageCode",
    "req_appCode",
)


def file_selection_directory(files: list[Path]) -> Path:
    """Return a directory that is safe to select completely with Ctrl+A."""
    if not files:
        raise ValueError("파일 선택창에 전달할 파일이 없습니다")

    resolved_files = {path.resolve() for path in files}
    directory = files[0].parent.resolve()
    if any(path.parent.resolve() != directory for path in files):
        raise ValueError("Ctrl+A로 선택할 파일은 모두 같은 폴더에 있어야 합니다")

    directory_files = {path.resolve() for path in directory.iterdir() if path.is_file()}
    if directory_files != resolved_files:
        raise ValueError("Ctrl+A 선택 폴더에는 이번 작업의 TXT 파일만 있어야 합니다")
    return directory


def file_dialog_selection_matches(value: str, files: list[Path]) -> bool:
    normalized = value.casefold()
    return all(
        path.name.casefold() in normalized or path.stem.casefold() in normalized
        for path in files
    )


def file_count_from_text(value: str) -> int | None:
    """Read the total count shown in the eTASClient submission footer."""
    match = re.search(r"파일\s*:\s*(\d+)\s*건", value)
    return int(match.group(1)) if match else None


def control_text_matches(value: str, expected: str) -> bool:
    """Compare multiline Windows control labels without layout whitespace."""
    return re.sub(r"\s+", "", value) == re.sub(r"\s+", "", expected)


def ensure_transmittable(validation: ValidationSummary) -> None:
    """Allow partial rejection while requiring a complete validation result."""
    if validation.transferable <= 0:
        raise UiAutomationError(
            "ETAS_NO_TRANSFERABLE_FILES",
            "전송가능 파일이 없어 실제 전송을 진행할 수 없습니다",
        )
    if validation.transferable + validation.rejected != validation.total:
        raise UiAutomationError(
            "ETAS_VALIDATION_AMBIGUOUS",
            "일부 파일의 전송가능 상태를 확인하지 못해 실제 전송을 중단했습니다",
        )


class _EtasResultFormParser(HTMLParser):
    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.action = ""
        self.method = ""
        self.fields: dict[str, str] = {}
        self._inside_form = False

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        attributes = {name.casefold(): value or "" for name, value in attrs}
        if tag.casefold() == "form" and not self.action:
            self.action = attributes.get("action", "").strip()
            self.method = attributes.get("method", "GET").strip().upper()
            self._inside_form = True
            return
        if tag.casefold() != "input" or not self._inside_form:
            return
        name = attributes.get("name", "").strip()
        if name in ETAS_RESULT_FIELDS:
            self.fields[name] = attributes.get("value", "")

    def handle_endtag(self, tag: str) -> None:
        if tag.casefold() == "form" and self._inside_form:
            self._inside_form = False


def parse_result_form_html(value: str) -> dict[str, object]:
    """Extract and validate the KOTSA result POST form without executing it."""
    if len(value.encode("utf-8")) > 128 * 1024:
        raise ValueError("공단 결과 HTML이 허용 크기를 초과했습니다")

    parser = _EtasResultFormParser()
    parser.feed(value)
    parsed = urlsplit(parser.action)
    if (
        parser.method != "POST"
        or parsed.scheme.casefold() != "https"
        or parsed.netloc.casefold() != ETAS_RESULT_ACTION_HOST
        or parsed.query or parsed.fragment
        or parsed.path != ETAS_RESULT_ACTION_PATH
    ):
        raise ValueError("공단 결과 폼의 전송 주소 또는 방식이 올바르지 않습니다")

    missing = [name for name in ETAS_RESULT_FIELDS if not parser.fields.get(name)]
    if missing:
        raise ValueError(f"공단 결과 폼 필드가 누락되었습니다: {', '.join(missing)}")
    if any(len(parser.fields[name]) > 4096 for name in ETAS_RESULT_FIELDS):
        raise ValueError("공단 결과 폼 필드가 허용 길이를 초과했습니다")

    return {
        "action": parser.action,
        "fields": {name: parser.fields[name] for name in ETAS_RESULT_FIELDS},
    }


class EtasClientUploader:
    WINDOW_TITLE_PATTERN = re.compile(r".*eTASClient.*", re.IGNORECASE)
    LOGIN_USER_ID = "IDC_EDIT_LOGIN_USER"
    LOGIN_PASSWORD_ID = "IDC_EDIT_LOGIN_PASS"
    LOGIN_BUTTON_ID = "IDC_BUTTON_LOGIN"
    LOGOUT_BUTTON_ID = "button1"
    GUIDE_CLOSE_ID = "btn_configClose"
    UPLOAD_TAB_ID = "IDC_BUTTON_UPLOAD_DATA"
    RESULT_REPORT_LABEL = "자료전송 결과확인"
    FILE_ADD_ID = "IDC_BUTTON_FILE_APPEND_M01"
    GRID_ID = "M01_DataGrid"
    UPLOAD_START_ID = "IDC_BUTTON_UPLOAD_START"
    FILE_NAME_EDIT_ID = 1148

    def __init__(self, config: AgentConfig) -> None:
        self.config = config

    def upload(
        self,
        *,
        files: list[Path],
        username: str,
        password: str,
        transmit: bool,
        on_validation: Callable[[ValidationSummary], None] | None = None,
    ) -> UploadResult:
        if not files:
            raise ValueError("eTASClient에 추가할 파일이 없습니다")
        for file_path in files:
            if not file_path.is_file() or file_path.suffix.casefold() != ".txt":
                raise ValueError(f"유효하지 않은 공단 TXT 파일: {file_path}")

        window = self._get_or_launch_window()
        self._login(window, username, password)
        self._close_guide_popup(window)
        self._open_submission_screen(window)
        LOGGER.info("eTASClient에 TXT %d개 추가 시작", len(files))
        self._add_files(window, files)
        self._wait_added_files(window, expected_total=len(files))
        LOGGER.info("eTASClient 파일 목록에 TXT %d개 추가 확인", len(files))
        validation = self._wait_validation(window, expected_total=len(files))
        if on_validation is not None:
            on_validation(validation)

        if not transmit:
            return UploadResult(validation=validation, transmitted=False)
        ensure_transmittable(validation)

        transmission = self._transmit(window)
        if self.config.capture_result_link and transmission.succeeded:
            # Reading the optional report happens after transmission. Never retry a
            # completed upload because a popup, browser or report page failed.
            try:
                self._close_analysis_result_popup(window.process_id())
                transmission.result_form_json = self._capture_result_form(window)
            except Exception:
                LOGGER.warning("공단 결과 조회 정보를 가져오지 못해 전송 집계만 사용합니다")
        return UploadResult(
            validation=validation,
            transmitted=True,
            transmission=transmission,
        )

    def close(self) -> None:
        terminate_processes(names={"eTASClient.exe"})

    def _get_or_launch_window(self):
        from pywinauto import Desktop
        import psutil

        desktop = Desktop(backend="uia")

        def find_window():
            for window in desktop.windows(visible_only=True):
                title_matches = self.WINDOW_TITLE_PATTERN.fullmatch(window.window_text())
                try:
                    process_matches = (
                        Path(psutil.Process(window.process_id()).exe()).name.casefold()
                        == "etasclient.exe"
                    )
                except (psutil.Error, OSError):
                    process_matches = False
                if title_matches or process_matches:
                    return desktop.window(handle=window.handle)
            return None

        existing = find_window()
        if existing is not None:
            return existing
        launch_shortcut(self.config.etas_shortcut)
        return wait_for(
            find_window,
            timeout=60,
            interval=self.config.ui_poll_seconds,
            code="ETASCLIENT_START_TIMEOUT",
            message="eTASClient 창이 열리지 않았습니다",
        )

    def _login(self, window, username: str, password: str) -> None:
        upload_tab = window.child_window(auto_id=self.UPLOAD_TAB_ID, control_type="RadioButton")
        if upload_tab.exists():
            logout = window.child_window(auto_id=self.LOGOUT_BUTTON_ID, control_type="Button")
            if logout.exists() and logout.is_enabled():
                logout.click()
                self._dismiss_simple_confirmation(window.process_id())

        user_edit = wait_for(
            lambda: self._existing(
                window.child_window(auto_id=self.LOGIN_USER_ID, control_type="Edit")
            ),
            timeout=30,
            interval=self.config.ui_poll_seconds,
            code="ETAS_LOGIN_SCREEN_TIMEOUT",
            message="eTASClient 로그인 화면을 찾지 못했습니다",
        )
        password_edit = window.child_window(
            auto_id=self.LOGIN_PASSWORD_ID,
            control_type="Edit",
        )
        login_button = window.child_window(
            auto_id=self.LOGIN_BUTTON_ID,
            control_type="Button",
        )
        user_edit.set_edit_text(username)
        password_edit.set_edit_text(password)
        login_button.click()

        wait_for(
            lambda: self._existing(
                window.child_window(
                    auto_id=self.UPLOAD_TAB_ID,
                    control_type="RadioButton",
                )
            ),
            timeout=60,
            interval=self.config.ui_poll_seconds,
            code="ETAS_LOGIN_FAILED",
            message="eTASClient 로그인 완료를 확인하지 못했습니다",
        )

    def _close_guide_popup(self, window) -> None:
        close_button = window.child_window(auto_id=self.GUIDE_CLOSE_ID, control_type="Button")
        if close_button.exists() and close_button.is_visible():
            close_button.click()

    def _open_submission_screen(self, window) -> None:
        upload_tab = window.child_window(
            auto_id=self.UPLOAD_TAB_ID,
            control_type="RadioButton",
        )
        upload_tab.click()
        wait_for(
            lambda: self._existing(
                window.child_window(auto_id=self.FILE_ADD_ID, control_type="Button")
            ),
            timeout=30,
            interval=self.config.ui_poll_seconds,
            code="ETAS_SUBMISSION_SCREEN_TIMEOUT",
            message="eTASClient 자료제출 화면을 찾지 못했습니다",
        )

    def _add_files(self, window, files: list[Path]) -> None:
        from pywinauto.keyboard import send_keys

        directory = file_selection_directory(files)
        add_button = window.child_window(auto_id=self.FILE_ADD_ID, control_type="Button")
        wait_for(
            lambda: add_button if add_button.exists() and add_button.is_enabled() else None,
            timeout=60,
            interval=self.config.ui_poll_seconds,
            code="ETAS_FILE_ADD_DISABLED",
            message="eTASClient 파일추가 버튼이 활성화되지 않았습니다",
        ).click()
        dialog = self._wait_file_dialog(window.process_id())
        file_name = dialog.child_window(
            control_id=self.FILE_NAME_EDIT_ID,
            class_name="Edit",
        )
        open_button = dialog.child_window(control_id=1, class_name="Button")

        # 작업별 격리 폴더로 이동한 뒤 실제 수동 절차와 동일하게 Ctrl+A로
        # 폴더 안의 TXT를 전부 선택한다. 파일명 입력란에 여러 경로를 붙이는
        # 방식은 eTASClient 대화상자가 창을 닫으면서도 0건을 반환할 수 있다.
        file_name.set_edit_text(str(directory))
        open_button.click_input()
        wait_for(
            lambda: True if not file_name.window_text().strip() else None,
            timeout=30,
            interval=self.config.ui_poll_seconds,
            code="ETAS_STAGE_DIRECTORY_NOT_OPENED",
            message="eTASClient 파일 선택창이 작업별 폴더로 이동하지 않았습니다",
        )
        time.sleep(0.5)

        # 이 구형 탐색기는 폴더 진입 직후 파일 목록에 직접 포커스를 줄 수
        # 없다. 실제 수동 검증과 동일하게 Tab 11회로 목록에 이동하고 첫
        # 파일을 선택한 다음 Ctrl+A를 보낸다.
        LOGGER.info("eTAS 파일 선택창 키 입력: Tab 11회 -> 아래 방향키 -> Ctrl+A")
        send_keys("{TAB 11}", pause=0.05)
        send_keys("{DOWN}", pause=0.1)
        send_keys("^a", pause=0.1)
        wait_for(
            lambda: (
                file_name.window_text()
                if file_dialog_selection_matches(file_name.window_text(), files)
                else None
            ),
            timeout=10,
            interval=self.config.ui_poll_seconds,
            code="ETAS_CTRL_A_FAILED",
            message="eTASClient 파일 선택창에서 Ctrl+A 전체 선택을 확인하지 못했습니다",
        )
        open_button.click_input()
        wait_for(
            lambda: True if not dialog.exists() else None,
            timeout=60,
            interval=self.config.ui_poll_seconds,
            code="ETAS_FILE_DIALOG_STUCK",
            message="eTASClient 파일 선택창이 닫히지 않았습니다",
        )

    def _wait_added_files(self, window, expected_total: int) -> None:
        def added_count():
            grid = window.child_window(auto_id=self.GRID_ID, control_type="DataGrid")
            if not grid.exists():
                return None
            visible_count = len(grid.descendants(control_type="DataItem"))
            if visible_count >= expected_total:
                return visible_count

            # eTASClient의 DataGrid는 대량 파일에서 현재 화면에 보이는 행만
            # UI Automation에 노출한다. 실제 전체 추가 건수는 하단의
            # `파일 : N 건` 텍스트로 확인해야 한다.
            texts = []
            for descendant in window.descendants():
                text = descendant.window_text().strip()
                if text:
                    texts.append(text)
            total_count = file_count_from_text("\n".join(texts))
            if total_count == expected_total:
                LOGGER.info(
                    "가상화된 eTAS 파일 목록 추가 확인: 화면=%d, 전체=%d",
                    visible_count,
                    total_count,
                )
                return total_count
            return None

        wait_for(
            added_count,
            timeout=min(60, self.config.validation_timeout_seconds),
            interval=self.config.ui_poll_seconds,
            code="ETAS_FILES_NOT_ADDED",
            message=(
                f"eTASClient 파일 목록에 TXT {expected_total}개가 추가되지 않았습니다"
            ),
        )

    def _wait_file_dialog(self, process_id: int):
        from pywinauto import Desktop

        desktop = Desktop(backend="win32")

        def find_dialog():
            for candidate in desktop.windows(class_name="#32770", visible_only=True):
                if candidate.process_id() != process_id:
                    continue
                spec = desktop.window(handle=candidate.handle)
                if spec.child_window(
                    control_id=self.FILE_NAME_EDIT_ID,
                    class_name="Edit",
                ).exists():
                    return spec
            return None

        return wait_for(
            find_dialog,
            timeout=30,
            interval=self.config.ui_poll_seconds,
            code="ETAS_FILE_DIALOG_TIMEOUT",
            message="eTASClient 파일 선택창을 찾지 못했습니다",
        )

    def _wait_validation(self, window, expected_total: int) -> ValidationSummary:
        deadline = time.monotonic() + self.config.validation_timeout_seconds
        last_text = ""
        while time.monotonic() < deadline:
            grid = window.child_window(auto_id=self.GRID_ID, control_type="DataGrid")
            if grid.exists():
                rows = grid.descendants(control_type="DataItem")
                if rows:
                    transferable = 0
                    rejected = 0
                    analyzing = False
                    for row in rows:
                        row_texts = {
                            descendant.window_text().strip()
                            for descendant in row.descendants()
                            if descendant.window_text().strip()
                        }
                        analyzing = analyzing or "분석중" in row_texts
                        if "전송불가" in row_texts:
                            rejected += 1
                        elif "전송가능" in row_texts:
                            transferable += 1
                    total = transferable + rejected
                    if not analyzing and total == expected_total:
                        return ValidationSummary(
                            total=total,
                            transferable=transferable,
                            rejected=rejected,
                            raw_status=f"전송가능={transferable};전송불가={rejected}",
                        )

                    # eTASClient DataGrid는 대량 파일에서 화면에 보이는 행만
                    # 상태 텍스트를 노출한다. 이 때문에 342개가 모두 검증돼도
                    # 현재 보이는 13개만 집계될 수 있다. 전송시작 버튼은 모든
                    # 파일의 분석이 끝나고 전송 가능한 경우에만 활성화되므로,
                    # 보이는 행에 분석중/전송불가가 없고 버튼이 활성화됐다면
                    # 전체 검증 완료로 판정한다.
                    upload_start = window.child_window(
                        auto_id=self.UPLOAD_START_ID,
                        control_type="Button",
                    )
                    if (
                        not analyzing
                        and transferable > 0
                        and rejected == 0
                        and upload_start.exists()
                        and upload_start.is_enabled()
                    ):
                        LOGGER.info(
                            "가상화된 eTAS 목록 검증 완료: 화면=%d, 전체=%d",
                            transferable,
                            expected_total,
                        )
                        return ValidationSummary(
                            total=expected_total,
                            transferable=expected_total,
                            rejected=0,
                            raw_status=(
                                f"전송가능={expected_total};전송불가=0;"
                                f"화면표시={transferable}"
                            ),
                        )

                texts: list[str] = []
                for descendant in grid.descendants():
                    text = descendant.window_text().strip()
                    if text:
                        texts.append(text)
                last_text = "\n".join(texts)
                if "분석중" not in last_text:
                    summary = self._parse_validation(last_text, expected_total)
                    if summary.total == expected_total:
                        return summary
            time.sleep(self.config.ui_poll_seconds)
        raise UiAutomationError(
            "ETAS_VALIDATION_TIMEOUT",
            f"eTASClient 검증 완료를 기다리다 시간 초과했습니다: {last_text[-500:]}",
        )

    @staticmethod
    def _parse_validation(text: str, expected_total: int) -> ValidationSummary:
        possible_match = re.search(r"전송가능\s*(\d+)\s*건", text)
        rejected_match = re.search(r"전송불가\s*(\d+)\s*건", text)
        possible = int(possible_match.group(1)) if possible_match else text.count("전송가능")
        rejected = int(rejected_match.group(1)) if rejected_match else text.count("전송불가")
        total = possible + rejected
        if total == 0 and expected_total == 1:
            if "전송가능" in text:
                possible = total = 1
            elif "전송불가" in text:
                rejected = total = 1
        return ValidationSummary(
            total=total,
            transferable=possible,
            rejected=rejected,
            raw_status=f"전송가능={possible};전송불가={rejected}",
        )

    def _close_analysis_result_popup(self, process_id: int) -> None:
        from pywinauto import Desktop

        desktop = Desktop(backend="uia")
        deadline = time.monotonic() + 15
        while time.monotonic() < deadline:
            for candidate in desktop.windows(visible_only=True):
                if candidate.process_id() != process_id:
                    continue
                try:
                    texts = [candidate.window_text()]
                    texts.extend(
                        item.window_text().strip()
                        for item in candidate.descendants()
                        if item.window_text().strip()
                    )
                    if not any(
                        "운행기록자료분석결과" in re.sub(r"\s+", "", text)
                        for text in texts
                    ):
                        continue
                    for button in candidate.descendants(control_type="Button"):
                        if (
                            re.sub(r"\s+", "", button.window_text()) == "닫기"
                            and button.is_enabled()
                        ):
                            button.click_input()
                            LOGGER.info("운행기록 자료분석 결과 팝업 닫기 완료")
                            return
                except Exception:
                    continue
            time.sleep(self.config.ui_poll_seconds)
        LOGGER.warning("운행기록 자료분석 결과 팝업 또는 닫기 버튼을 찾지 못했습니다")

    def _capture_result_form(self, window) -> str:
        button = None
        for control_type in ("RadioButton", "Button"):
            for candidate in window.descendants(control_type=control_type):
                try:
                    if not control_text_matches(
                        candidate.window_text(),
                        self.RESULT_REPORT_LABEL,
                    ):
                        continue
                    if candidate.is_enabled() and candidate.is_visible():
                        button = candidate
                        LOGGER.info(
                            "자료전송 결과확인 버튼 탐색 완료: automation_id=%s",
                            candidate.element_info.automation_id,
                        )
                        break
                except Exception:
                    continue
            if button is not None:
                break
        if button is None:
            LOGGER.warning("자료전송 결과확인 버튼을 찾지 못해 결과 링크 정보를 저장하지 못했습니다")
            return ""

        result_file = self.config.result_html_path
        previous_signature = self._file_signature(result_file)
        last_error: Exception | None = None
        try:
            button.click_input()
            deadline = time.monotonic() + 30
            while time.monotonic() < deadline:
                current_signature = self._file_signature(result_file)
                if current_signature is not None and current_signature != previous_signature:
                    try:
                        payload = parse_result_form_html(
                            result_file.read_text(encoding="utf-8-sig")
                        )
                    except (OSError, UnicodeError, ValueError) as error:
                        last_error = error
                    else:
                        LOGGER.info(
                            "공단 자료전송 결과 POST 폼 캡처 완료: host=%s",
                            urlsplit(str(payload["action"])).netloc,
                        )
                        return json.dumps(
                            payload,
                            ensure_ascii=False,
                            separators=(",", ":"),
                        )
                time.sleep(0.1)
        except Exception:
            LOGGER.exception("자료전송 결과확인 버튼 처리 중 오류")
            return ""

        if last_error is not None:
            LOGGER.warning(
                "자료전송 결과 HTML을 읽었지만 유효한 POST 폼으로 해석하지 못했습니다: %s",
                last_error,
            )
        else:
            LOGGER.warning("자료전송 결과 HTML이 새로 생성되지 않았습니다: %s", result_file)
        return ""

    @staticmethod
    def _file_signature(path: Path) -> tuple[int, int] | None:
        try:
            stat = path.stat()
            return stat.st_mtime_ns, stat.st_size
        except OSError:
            return None

    def _transmit(self, window) -> TransmissionSummary:
        button = window.child_window(auto_id=self.UPLOAD_START_ID, control_type="Button")
        if not button.exists() or not button.is_enabled():
            raise UiAutomationError("ETAS_UPLOAD_BUTTON_DISABLED", "전송시작 버튼이 비활성 상태입니다")
        button.click()
        return self._wait_transmit_completion(window.process_id())

    def _wait_transmit_completion(self, process_id: int) -> TransmissionSummary:
        from pywinauto import Desktop

        # eTAS 완료/확인 팝업은 UIA에서는 메인 창의 자식으로 합쳐지지만,
        # win32에서는 독립 #32770 대화상자로 안정적으로 탐색된다.
        desktop = Desktop(backend="win32")
        deadline = time.monotonic() + self.config.transmit_timeout_seconds
        while time.monotonic() < deadline:
            for candidate in desktop.windows(class_name="#32770", visible_only=True):
                if candidate.process_id() != process_id:
                    continue
                texts = [candidate.window_text()]
                texts.extend(child.window_text() for child in candidate.children())
                message = "\n".join(text for text in texts if text)
                if "소속차량이 아닙니다" in message or "사업자등록번호" in message and "불일치" in message:
                    raise UiAutomationError(
                        "ETAS_ACCOUNT_MISMATCH",
                        "사업자 또는 소속차량 불일치가 감지되어 전송을 중단했습니다",
                    )
                if "전송하시겠습니까" in message:
                    candidate.set_focus()
                    candidate.type_keys("{ENTER}")
                    continue
                if "운행기록 자료전송이 완료되었습니다" in message:
                    summary = self._parse_transmission(message)
                    if summary is None:
                        continue
                    dialog = desktop.window(handle=candidate.handle)
                    ok = dialog.child_window(title="확인", class_name="Button")
                    if ok.exists():
                        ok.click_input()
                    return summary
            time.sleep(self.config.ui_poll_seconds)
        raise UiAutomationError("ETAS_TRANSMIT_TIMEOUT", "eTAS 전송 완료를 기다리다 시간 초과했습니다")

    @staticmethod
    def _parse_transmission(message: str) -> TransmissionSummary | None:
        total_match = re.search(r"전체\s*자료\s*:\s*(\d+)\s*건", message)
        succeeded_match = re.search(r"전송\s*완료\s*:\s*(\d+)\s*건", message)
        failed_match = re.search(r"전송\s*제외\(실패\)\s*:\s*(\d+)\s*건", message)
        if not (total_match and succeeded_match and failed_match):
            return None
        return TransmissionSummary(
            total=int(total_match.group(1)),
            succeeded=int(succeeded_match.group(1)),
            failed=int(failed_match.group(1)),
            raw_status=message,
        )

    def _dismiss_simple_confirmation(self, process_id: int) -> None:
        from pywinauto import Desktop

        desktop = Desktop(backend="uia")
        for candidate in desktop.windows(visible_only=True):
            if candidate.process_id() != process_id or candidate.class_name() != "#32770":
                continue
            buttons = candidate.descendants(control_type="Button")
            if len(buttons) == 1:
                buttons[0].click()
                return

    @staticmethod
    def _existing(spec):
        return spec if spec.exists() and spec.is_visible() else None
