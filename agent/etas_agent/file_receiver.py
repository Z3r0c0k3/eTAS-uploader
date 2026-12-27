from __future__ import annotations

import hashlib
import os
import re
import uuid
from collections.abc import Iterable
from dataclasses import dataclass
from pathlib import Path

from .paths import resolve_dtr_destination, resolve_itr_archive_destination


SHA256_PATTERN = re.compile(r"^[0-9a-fA-F]{64}$")


@dataclass(frozen=True, slots=True)
class ReceivedDtr:
    path: Path
    size: int
    sha256: str
    already_existed: bool


class DtrFileReceiver:
    def __init__(self, input_dir: Path, max_upload_bytes: int) -> None:
        self.input_dir = input_dir
        self.max_upload_bytes = max_upload_bytes

    def receive(
        self,
        *,
        file_name: str,
        expected_size: int,
        expected_sha256: str,
        chunks: Iterable[bytes],
    ) -> ReceivedDtr:
        if expected_size <= 0:
            raise ValueError("DTR expected_size는 1 이상이어야 합니다")
        if expected_size > self.max_upload_bytes:
            raise ValueError("DTR 파일이 허용된 최대 크기를 초과했습니다")
        if not SHA256_PATTERN.fullmatch(expected_sha256):
            raise ValueError("DTR SHA-256은 64자리 16진수여야 합니다")
        destination = resolve_dtr_destination(self.input_dir, file_name)
        expected_hash = expected_sha256.casefold()
        if destination.exists():
            actual_hash = hash_file(destination)
            actual_size = destination.stat().st_size
            if actual_hash.casefold() == expected_hash and expected_size == actual_size:
                return ReceivedDtr(destination, actual_size, actual_hash, True)
            raise FileExistsError(f"같은 이름의 다른 DTR 파일이 이미 있습니다: {destination.name}")

        temporary = destination.with_name(f".{destination.name}.{uuid.uuid4().hex}.part")
        digest = hashlib.sha256()
        total = 0
        try:
            with temporary.open("xb") as output:
                for chunk in chunks:
                    if not chunk:
                        continue
                    total += len(chunk)
                    if total > self.max_upload_bytes:
                        raise ValueError("DTR 파일이 허용된 최대 크기를 초과했습니다")
                    output.write(chunk)
                    digest.update(chunk)
                output.flush()
                os.fsync(output.fileno())

            actual_hash = digest.hexdigest().upper()
            if total != expected_size:
                raise ValueError(f"DTR 크기 불일치: expected={expected_size}, actual={total}")
            if actual_hash.casefold() != expected_hash:
                raise ValueError("DTR SHA-256이 일치하지 않습니다")
            temporary.replace(destination)
            return ReceivedDtr(destination, total, actual_hash, False)
        except Exception:
            temporary.unlink(missing_ok=True)
            raise


class ItrArchiveReceiver(DtrFileReceiver):
    def receive(
        self,
        *,
        file_name: str,
        expected_size: int,
        expected_sha256: str,
        chunks: Iterable[bytes],
    ) -> ReceivedDtr:
        return self._receive_archive(
            file_name=file_name,
            expected_size=expected_size,
            expected_sha256=expected_sha256,
            chunks=chunks,
        )

    def _receive_archive(
        self,
        *,
        file_name: str,
        expected_size: int,
        expected_sha256: str,
        chunks: Iterable[bytes],
    ) -> ReceivedDtr:
        if expected_size <= 0:
            raise ValueError("ITR archive expected_size는 1 이상이어야 합니다")
        if expected_size > self.max_upload_bytes:
            raise ValueError("ITR 압축 파일이 허용된 최대 크기를 초과했습니다")
        if not SHA256_PATTERN.fullmatch(expected_sha256):
            raise ValueError("ITR archive SHA-256은 64자리 16진수여야 합니다")
        destination = resolve_itr_archive_destination(self.input_dir, file_name)
        expected_hash = expected_sha256.casefold()
        if destination.exists():
            actual_hash = hash_file(destination)
            actual_size = destination.stat().st_size
            if actual_hash.casefold() == expected_hash and expected_size == actual_size:
                return ReceivedDtr(destination, actual_size, actual_hash, True)
            raise FileExistsError(f"같은 이름의 다른 ITR 압축 파일이 이미 있습니다: {destination.name}")

        temporary = destination.with_name(f".{destination.name}.{uuid.uuid4().hex}.part")
        digest = hashlib.sha256()
        total = 0
        try:
            with temporary.open("xb") as output:
                for chunk in chunks:
                    if not chunk:
                        continue
                    total += len(chunk)
                    if total > self.max_upload_bytes:
                        raise ValueError("ITR 압축 파일이 허용된 최대 크기를 초과했습니다")
                    output.write(chunk)
                    digest.update(chunk)
                output.flush()
                os.fsync(output.fileno())
            actual_hash = digest.hexdigest().upper()
            if total != expected_size:
                raise ValueError(f"ITR archive 크기 불일치: expected={expected_size}, actual={total}")
            if actual_hash.casefold() != expected_hash:
                raise ValueError("ITR archive SHA-256이 일치하지 않습니다")
            temporary.replace(destination)
            return ReceivedDtr(destination, total, actual_hash, False)
        except Exception:
            temporary.unlink(missing_ok=True)
            raise


def hash_file(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as source:
        for chunk in iter(lambda: source.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest().upper()
