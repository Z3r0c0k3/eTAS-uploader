from __future__ import annotations

import argparse
import logging
from pathlib import Path

from etas_agent.config import AgentConfig
from etas_agent.dtr2txt import Dtr2TxtConverter
from etas_agent.etas_client import EtasClientUploader
from etas_agent.models import UploadResult
from etas_agent.paths import resolve_dtr_file, validate_job_id


def main() -> int:
    parser = argparse.ArgumentParser(
        description="로그인된 eTASClient 세션으로 변환, 검증 및 선택적 전송 수행"
    )
    parser.add_argument("--config", type=Path, required=True)
    parser.add_argument("--job-id", required=True)
    parser.add_argument("--dtr-file-name", required=True)
    parser.add_argument(
        "--transmit",
        action="store_true",
        help="검증 통과 후 실제 전송까지 수행",
    )
    parser.add_argument(
        "--existing-files",
        action="store_true",
        help="DTR 변환을 생략하고 C:\\eTAS의 기존 TXT 파일 사용",
    )
    parser.add_argument(
        "--limit-files",
        type=int,
        help="진단용으로 앞에서 지정한 개수의 TXT 파일만 선택",
    )
    parser.add_argument(
        "--use-current-list",
        action="store_true",
        help="eTAS 화면에 이미 등록된 파일을 그대로 검증/전송",
    )
    parser.add_argument(
        "--capture-completion",
        action="store_true",
        help="현재 떠 있는 전송 완료창의 결과만 수집",
    )
    args = parser.parse_args()

    logging.basicConfig(
        level=logging.INFO,
        format="%(asctime)s %(levelname)s %(name)s %(message)s",
    )
    config = AgentConfig.load(args.config)
    config.ensure_directories()
    job_id = validate_job_id(args.job_id)
    source = resolve_dtr_file(config.input_dir, args.dtr_file_name)

    uploader = EtasClientUploader(config)
    if args.capture_completion:
        window = uploader._get_or_launch_window()
        transmission = uploader._wait_transmit_completion(window.process_id())
        print(
            "ETAS_TRANSMISSION_RESULT="
            f"total={transmission.total};"
            f"succeeded={transmission.succeeded};"
            f"failed={transmission.failed}"
        )
        return 0
    if args.use_current_list:
        expected_total = args.limit_files
        if expected_total is None or expected_total < 1:
            raise ValueError("--use-current-list에는 --limit-files 1 이상이 필요합니다")
        window = uploader._get_or_launch_window()
        validation = uploader._wait_validation(window, expected_total)
        if args.transmit:
            transmission = uploader._transmit(window)
        else:
            transmission = None
        result = UploadResult(
            validation=validation,
            transmitted=args.transmit,
            transmission=transmission,
        )
        print(
            "ETAS_SESSION_OK="
            f"total={result.validation.total};"
            f"transferable={result.validation.transferable};"
            f"rejected={result.validation.rejected};"
            f"transmitted={result.transmitted};"
            f"transmission_total={result.transmission.total if result.transmission else 0};"
            f"transmission_succeeded={result.transmission.succeeded if result.transmission else 0};"
            f"transmission_failed={result.transmission.failed if result.transmission else 0}"
        )
        return 0

    if args.existing_files:
        files = sorted(
            path
            for path in config.converted_dir.iterdir()
            if path.is_file() and path.suffix.casefold() == ".txt"
        )
    else:
        conversion = Dtr2TxtConverter(config).convert(job_id, source)
        files = [Path(item.source_path) for item in conversion.files]
    if args.limit_files is not None:
        if args.limit_files < 1:
            raise ValueError("--limit-files는 1 이상이어야 합니다")
        files = files[: args.limit_files]
    if not files:
        raise FileNotFoundError("eTAS에 추가할 TXT 파일이 없습니다")

    # 이 PoC는 사용자가 직접 로그인한 현재 세션만 사용한다. 로그인 폼은 조작하지 않는다.
    uploader._login = lambda window, username, password: None  # type: ignore[method-assign]
    result = uploader.upload(
        files=files,
        username="",
        password="",
        transmit=args.transmit,
    )
    print(
        "ETAS_SESSION_OK="
        f"total={result.validation.total};"
        f"transferable={result.validation.transferable};"
        f"rejected={result.validation.rejected};"
        f"transmitted={result.transmitted}"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
