from __future__ import annotations

import hashlib
import json
import ntpath
import os
import shutil
import tarfile
import unicodedata
from pathlib import Path, PureWindowsPath

from .config import AgentConfig
from .models import ConversionResult, OutputFile
from .paths import validate_job_id


class ItrArchivePreparer:
    MAX_FILES = 2_000
    MAX_MANIFEST_BYTES = 2 * 1024 * 1024

    def __init__(self, config: AgentConfig, *, gnc: bool = False) -> None:
        self.config = config
        self.gnc = gnc

    def prepare(self, job_id: str, archive_path: Path) -> ConversionResult:
        stage_dir = self.config.state_dir / "work" / validate_job_id(job_id) / ("gnc-input" if self.gnc else "itr")
        stage_dir.mkdir(parents=True, exist_ok=False)
        try:
            outputs = self._extract(archive_path, stage_dir)
        except Exception:
            shutil.rmtree(stage_dir, ignore_errors=True)
            raise
        return ConversionResult(source=archive_path, files=tuple(outputs))

    def _extract(self, archive_path: Path, stage_dir: Path) -> list[OutputFile]:
        with tarfile.open(archive_path, mode="r:gz") as archive:
            members: dict[str, tarfile.TarInfo] = {}
            for member in archive:
                if member.name in members or len(members) >= self.MAX_FILES + 1:
                    raise ValueError("압축 파일에 중복되거나 너무 많은 항목이 있습니다")
                members[member.name] = member
            manifest_member = members.get("manifest.json")
            if (
                manifest_member is None
                or not manifest_member.isfile()
                or manifest_member.size <= 0
                or manifest_member.size > self.MAX_MANIFEST_BYTES
            ):
                raise ValueError("운행기록 압축 파일의 manifest.json이 올바르지 않습니다")
            manifest_source = archive.extractfile(manifest_member)
            if manifest_source is None:
                raise ValueError("운행기록 manifest.json을 읽을 수 없습니다")
            manifest = json.loads(manifest_source.read().decode("utf-8"))
            items = manifest.get("files") if isinstance(manifest, dict) else None
            if not isinstance(items, list) or manifest.get("version") != 1:
                raise ValueError("지원하지 않는 운행기록 압축 매니페스트입니다")
            if manifest.get("fileCount") != len(items) or not (1 <= len(items) <= self.MAX_FILES):
                raise ValueError("운행기록 압축 파일 개수가 올바르지 않습니다")

            expected_names = {"manifest.json"}
            seen_names: set[str] = set()
            outputs: list[OutputFile] = []
            total_size = 0
            # The first GNC manifest entry fixes the format for the entire batch.
            suffix = None if self.gnc else ".txt"
            for item in items:
                if not isinstance(item, dict):
                    raise ValueError("운행기록 파일 매니페스트 항목이 올바르지 않습니다")
                archive_name = item.get("archiveName")
                file_name = unicodedata.normalize("NFC", str(item.get("fileName", "")))
                expected_size = item.get("size")
                expected_sha256 = str(item.get("sha256", "")).casefold()
                if not isinstance(archive_name, str) or not archive_name.startswith("files/"):
                    raise ValueError("운행기록 압축 내부 경로가 올바르지 않습니다")
                if Path(archive_name).as_posix() != archive_name or ".." in Path(archive_name).parts:
                    raise ValueError("운행기록 압축 내부 경로가 안전하지 않습니다")
                if suffix is None:
                    suffix = Path(archive_name).suffix
                    if suffix not in (".d20", ".txt"):
                        raise ValueError("GNC-2000 묶음에는 D20 또는 TXT 파일이 필요합니다")
                self.validate_file_name(file_name, suffix)
                name_key = file_name.casefold()
                if name_key in seen_names:
                    raise ValueError(f"중복된 운행기록 파일명입니다: {file_name}")
                seen_names.add(name_key)
                if not isinstance(expected_size, int) or expected_size <= 0:
                    raise ValueError(f"운행기록 크기가 올바르지 않습니다: {file_name}")
                if len(expected_sha256) != 64 or any(ch not in "0123456789abcdef" for ch in expected_sha256):
                    raise ValueError(f"운행기록 SHA-256이 올바르지 않습니다: {file_name}")
                if archive_name in expected_names or not archive_name.endswith(suffix):
                    raise ValueError("압축 항목 이름이 올바르지 않습니다")
                member = members.get(archive_name)
                if member is None or not member.isfile() or member.size != expected_size:
                    raise ValueError(f"운행기록 압축 내부 파일이 매니페스트와 다릅니다: {file_name}")
                expected_names.add(archive_name)
                total_size += expected_size
                if total_size > self.config.grpc_max_upload_bytes:
                    raise ValueError("운행기록 전체 크기가 허용 한도를 초과했습니다")

                source = archive.extractfile(member)
                if source is None:
                    raise ValueError(f"운행기록을 읽을 수 없습니다: {file_name}")
                destination = stage_dir / file_name
                temporary = destination.with_name(f".{destination.name}.part")
                digest = hashlib.sha256()
                with temporary.open("xb") as output:
                    while chunk := source.read(1024 * 1024):
                        if self.gnc and suffix == ".txt" and output.tell() == 0:
                            if not chunk.startswith(b"############GNC-2000"):
                                raise ValueError("GNC-2000 TXT 헤더가 올바르지 않습니다")
                        output.write(chunk)
                        digest.update(chunk)
                    output.flush()
                    os.fsync(output.fileno())
                if digest.hexdigest().casefold() != expected_sha256:
                    temporary.unlink(missing_ok=True)
                    raise ValueError(f"운행기록 SHA-256이 일치하지 않습니다: {file_name}")
                temporary.replace(destination)
                outputs.append(
                    OutputFile(
                        name=file_name,
                        source_path=f"{archive_path}!{archive_name}",
                        staged_path=str(destination),
                        size=expected_size,
                    )
                )

            if set(members) != expected_names:
                raise ValueError("운행기록 압축 파일에 매니페스트에 없는 항목이 포함되어 있습니다")
            return outputs

    @staticmethod
    def validate_file_name(file_name: str, suffix: str) -> None:
        windows_path = PureWindowsPath(file_name)
        # Python 3.11–3.12 use pathlib. Python 3.15 removed its is_reserved method.
        reserved = ntpath.isreserved(file_name) if hasattr(ntpath, "isreserved") else windows_path.is_reserved()
        if (not file_name or windows_path.name != file_name or reserved
                or Path(file_name).suffix.casefold() != suffix):
            raise ValueError(f"경로가 없는 {suffix} 파일명이 필요합니다")
        if any(ord(ch) < 32 or ch in '<>:"/\\|?*' for ch in file_name):
            raise ValueError("Windows에서 사용할 수 없는 파일명입니다")
