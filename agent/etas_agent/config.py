from __future__ import annotations

import os
import tomllib
from dataclasses import dataclass
from pathlib import Path


@dataclass(frozen=True, slots=True)
class AgentConfig:
    grpc_bind: str
    grpc_allow_insecure: bool
    grpc_server_cert: Path | None
    grpc_server_key: Path | None
    grpc_client_ca: Path | None
    grpc_max_upload_bytes: int
    input_dir: Path
    itr_input_dir: Path
    converted_dir: Path
    state_dir: Path
    desktop_dir: Path
    dtr_executable: Path
    gnc_executable: Path
    dtr_shortcut: Path
    etas_shortcut: Path
    result_html_path: Path
    conversion_timeout_seconds: int
    validation_timeout_seconds: int
    transmit_timeout_seconds: int
    ui_poll_seconds: float
    delete_inputs_after_job: bool
    input_retention_days: int
    job_retention_days: int
    capture_result_link: bool = False

    @classmethod
    def load(cls, path: Path) -> "AgentConfig":
        with path.open("rb") as config_file:
            raw = tomllib.load(config_file)

        paths = raw.get("paths", {})
        timeouts = raw.get("timeouts", {})
        ui = raw.get("ui", {})
        desktop_default = Path.home() / "Desktop"
        desktop = Path(paths.get("desktop_dir", desktop_default))
        input_dir = Path(paths.get("input_dir", r"C:\DTR_file"))
        local_app_data = Path(
            os.environ.get("LOCALAPPDATA", Path.home() / "AppData" / "Local")
        )
        grpc = raw.get("grpc", {})
        privacy = raw.get("privacy", {})

        def optional_path(value: str | None) -> Path | None:
            return Path(value) if value else None

        return cls(
            grpc_bind=grpc.get("bind", "127.0.0.1:50051"),
            grpc_allow_insecure=bool(grpc.get("allow_insecure", False)),
            grpc_server_cert=optional_path(grpc.get("server_cert")),
            grpc_server_key=optional_path(grpc.get("server_key")),
            grpc_client_ca=optional_path(grpc.get("client_ca")),
            grpc_max_upload_bytes=int(grpc.get("max_upload_bytes", 512 * 1024 * 1024)),
            input_dir=input_dir,
            itr_input_dir=Path(paths.get("itr_input_dir", r"C:\ITR_file")),
            converted_dir=Path(paths.get("converted_dir", r"C:\eTAS")),
            state_dir=Path(paths.get("state_dir", input_dir / ".agent")),
            desktop_dir=desktop,
            dtr_executable=Path(paths.get("dtr_executable", r"C:\DTR2Txt.exe")),
            gnc_executable=Path(paths.get(
                "gnc_executable",
                r"C:\GNC-2000_변환프로그램_Ver1.0.35\그린코어교통안전공단변환프로그램2000.exe",
            )),
            dtr_shortcut=Path(paths.get("dtr_shortcut", desktop / "DTR2Txt.lnk")),
            etas_shortcut=Path(paths.get("etas_shortcut", desktop / "ETASClient.lnk")),
            result_html_path=Path(
                paths.get(
                    "result_html_path",
                    local_app_data / "ETAS_Client" / "Convert" / "temp.html",
                )
            ),
            conversion_timeout_seconds=int(timeouts.get("conversion_seconds", 900)),
            validation_timeout_seconds=int(timeouts.get("validation_seconds", 600)),
            transmit_timeout_seconds=int(timeouts.get("transmit_seconds", 900)),
            capture_result_link=bool(ui.get("capture_result_link", False)),
            ui_poll_seconds=float(ui.get("poll_seconds", 0.5)),
            delete_inputs_after_job=bool(privacy.get("delete_inputs_after_job", True)),
            input_retention_days=int(privacy.get("input_retention_days", 7)),
            job_retention_days=int(privacy.get("job_retention_days", 90)),
        )

    def ensure_directories(self) -> None:
        if self.grpc_max_upload_bytes <= 0:
            raise ValueError("grpc.max_upload_bytes는 1 이상이어야 합니다")
        if self.job_retention_days <= 0:
            raise ValueError("privacy.job_retention_days는 1 이상이어야 합니다")
        if self.input_retention_days <= 0:
            raise ValueError("privacy.input_retention_days는 1 이상이어야 합니다")
        self.input_dir.mkdir(parents=True, exist_ok=True)
        self.itr_input_dir.mkdir(parents=True, exist_ok=True)
        self.converted_dir.mkdir(parents=True, exist_ok=True)
        self.state_dir.mkdir(parents=True, exist_ok=True)
        (self.state_dir / "jobs").mkdir(parents=True, exist_ok=True)
        (self.state_dir / "screenshots").mkdir(parents=True, exist_ok=True)

        for shortcut in (self.dtr_shortcut, self.etas_shortcut):
            if not shortcut.is_file():
                raise FileNotFoundError(f"바탕화면 바로가기를 찾을 수 없습니다: {shortcut}")
        if not self.dtr_executable.is_file():
            raise FileNotFoundError(f"DTR2Txt 실행 파일을 찾을 수 없습니다: {self.dtr_executable}")
        if not self.grpc_allow_insecure:
            for tls_file in (self.grpc_server_cert, self.grpc_server_key, self.grpc_client_ca):
                if tls_file is None or not tls_file.is_file():
                    raise FileNotFoundError("mTLS 사용 시 server_cert, server_key, client_ca가 모두 필요합니다")
