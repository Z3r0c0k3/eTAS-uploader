from __future__ import annotations

import re
from pathlib import Path


JOB_ID_PATTERN = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$")


class UnsafePathError(ValueError):
    pass


def validate_job_id(job_id: str) -> str:
    if not JOB_ID_PATTERN.fullmatch(job_id):
        raise UnsafePathError("job_id는 영문, 숫자, 점, 밑줄, 하이픈만 1~64자로 사용할 수 있습니다")
    return job_id


def resolve_dtr_file(input_dir: Path, file_name: str, *, gnc: bool = False) -> Path:
    candidate = resolve_dtr_destination(input_dir, file_name)
    if candidate.suffix.casefold() != (".d20" if gnc else ".dtr"):
        raise UnsafePathError("운행기록장치와 원본 파일의 확장자가 다릅니다")
    if not candidate.is_file():
        raise FileNotFoundError(candidate)
    return candidate.resolve(strict=True)


def resolve_dtr_destination(input_dir: Path, file_name: str) -> Path:
    if "/" in file_name or "\\" in file_name or ":" in file_name:
        raise UnsafePathError("DTR 요청에는 파일명만 전달할 수 있습니다")
    candidate_name = Path(file_name)
    if candidate_name.name != file_name or candidate_name.is_absolute():
        raise UnsafePathError("DTR 요청에는 파일명만 전달할 수 있습니다")
    if candidate_name.suffix.casefold() not in (".dtr", ".d20"):
        raise UnsafePathError(".DTR 또는 .D20 파일만 처리할 수 있습니다")

    input_dir.mkdir(parents=True, exist_ok=True)
    base = input_dir.resolve(strict=True)
    candidate = base / candidate_name.name
    if candidate.parent != base or candidate.is_symlink():
        raise UnsafePathError("입력 경로 밖의 파일은 처리할 수 없습니다")
    return candidate


def resolve_itr_archive_file(input_dir: Path, file_name: str) -> Path:
    candidate = resolve_itr_archive_destination(input_dir, file_name)
    if not candidate.is_file():
        raise FileNotFoundError(candidate)
    return candidate.resolve(strict=True)


def resolve_itr_archive_destination(input_dir: Path, file_name: str) -> Path:
    if "/" in file_name or "\\" in file_name:
        raise UnsafePathError("ITR 요청에는 파일명만 전달할 수 있습니다")
    candidate_name = Path(file_name)
    if candidate_name.name != file_name or candidate_name.is_absolute():
        raise UnsafePathError("ITR 요청에는 파일명만 전달할 수 있습니다")
    if not candidate_name.name.casefold().endswith(".tar.gz"):
        raise UnsafePathError(".tar.gz ITR 배치 파일만 처리할 수 있습니다")

    input_dir.mkdir(parents=True, exist_ok=True)
    base = input_dir.resolve(strict=True)
    candidate = base / candidate_name.name
    if candidate.parent != base or candidate.is_symlink():
        raise UnsafePathError("입력 경로 밖의 파일은 처리할 수 없습니다")
    return candidate
