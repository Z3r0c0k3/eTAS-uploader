from __future__ import annotations

import json
import hashlib
import io
import os
import tempfile
import tarfile
import time
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

from etas_agent.dtr2txt import Dtr2TxtConverter, snapshot_txt_files
from etas_agent.etas_client import (
    EtasClientUploader,
    control_text_matches,
    ensure_transmittable,
    file_dialog_selection_matches,
    file_count_from_text,
    file_selection_directory,
    parse_result_form_html,
)
from etas_agent.file_receiver import DtrFileReceiver
from etas_agent.itr_archive import ItrArchivePreparer
from etas_agent.job_store import JobStore
from etas_agent.models import (
    ConversionResult,
    DeviceType,
    JobRecord,
    JobRequest,
    JobState,
    OutputFile,
    SubmitMode,
    TransmissionSummary,
    UploadResult,
    ValidationSummary,
)
from etas_agent.paths import UnsafePathError, resolve_dtr_file, validate_job_id
from etas_agent.pipeline import JobPipeline
from etas_agent.ui import UiAutomationError


class ItrArchiveTests(unittest.TestCase):
    def test_extracts_verified_unicode_txt_files(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            archive_path = root / "batch.tar.gz"
            files = [
                ("files/000001.txt", "20260601-가상00가0000-X-01-0000000.TXT", b"first"),
                ("files/000002.txt", "20260602-가상00가0000-X-01-0000000.TXT", b"second"),
            ]
            manifest = {
                "version": 1,
                "fileCount": len(files),
                "files": [
                    {
                        "archiveName": archive_name,
                        "fileName": file_name,
                        "size": len(contents),
                        "sha256": hashlib.sha256(contents).hexdigest(),
                    }
                    for archive_name, file_name, contents in files
                ],
            }
            with tarfile.open(archive_path, "w:gz") as archive:
                manifest_bytes = json.dumps(manifest, ensure_ascii=False).encode("utf-8")
                manifest_info = tarfile.TarInfo("manifest.json")
                manifest_info.size = len(manifest_bytes)
                archive.addfile(manifest_info, io.BytesIO(manifest_bytes))
                for archive_name, _, contents in files:
                    info = tarfile.TarInfo(archive_name)
                    info.size = len(contents)
                    archive.addfile(info, io.BytesIO(contents))

            preparer = ItrArchivePreparer(
                SimpleNamespace(state_dir=root / ".agent", grpc_max_upload_bytes=1024)
            )
            result = preparer.prepare("job-itr", archive_path)
            self.assertEqual([item.name for item in result.files], [item[1] for item in files])
            self.assertEqual(
                [Path(item.staged_path).read_bytes() for item in result.files],
                [b"first", b"second"],
            )


class PathTests(unittest.TestCase):
    def test_accepts_dtr_under_input_root(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            source = root / "sample.DTR"
            source.write_bytes(b"dtr")
            self.assertEqual(resolve_dtr_file(root, "sample.DTR"), source.resolve())

    def test_rejects_path_traversal(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            with self.assertRaises(UnsafePathError):
                resolve_dtr_file(root, "..\\sample.DTR")

    def test_rejects_invalid_job_id(self) -> None:
        with self.assertRaises(UnsafePathError):
            validate_job_id("../../job")


class SnapshotTests(unittest.TestCase):
    def test_only_txt_files_are_fingerprinted(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / "a.TXT").write_bytes(b"a")
            (root / "b.txt").write_bytes(b"bb")
            (root / "c.DTR").write_bytes(b"ccc")
            result = snapshot_txt_files(root)
            self.assertEqual(set(result), {"a.TXT", "b.txt"})
            self.assertEqual(result["b.txt"].size, 2)

    def test_clears_only_files_from_converted_directory(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            converted = root / "eTAS"
            converted.mkdir()
            input_directory = root / "DTR_file"
            input_directory.mkdir()
            source_dtr = input_directory / "source.DTR"
            source_dtr.write_bytes(b"dtr")
            (converted / "converted.TXT").write_bytes(b"txt")
            (converted / "old.tmp").write_bytes(b"tmp")
            preserved_directory = converted / "preserved"
            preserved_directory.mkdir()
            preserved_child = preserved_directory / "keep.TXT"
            preserved_child.write_bytes(b"keep")

            converter = Dtr2TxtConverter(SimpleNamespace(converted_dir=converted))
            converter.clear_converted_files()

            self.assertFalse((converted / "converted.TXT").exists())
            self.assertFalse((converted / "old.tmp").exists())
            self.assertTrue(preserved_child.exists())
            self.assertTrue(source_dtr.exists())


class ValidationParserTests(unittest.TestCase):
    def test_matches_multiline_result_report_label_only(self) -> None:
        self.assertTrue(control_text_matches("자료전송\n결과확인", "자료전송 결과확인"))
        self.assertFalse(control_text_matches("검증모드", "자료전송 결과확인"))

    def test_parses_kotsa_result_post_form(self) -> None:
        result = parse_result_form_html(
            """
            <form method="POST" action="https://etas.kotsa.or.kr/cs/linkapi/open.do">
              <input name="secure_Key" value="secret-token" />
              <input name="enterp_Code" value="0000000000" />
              <input name="enterp_Name" value="가상운수" />
              <input name="req_pageCode" value="result" />
              <input name="req_appCode" value="client" />
            </form>
            """
        )
        self.assertEqual(result["action"], "https://etas.kotsa.or.kr/cs/linkapi/open.do")
        self.assertEqual(result["fields"]["secure_Key"], "secret-token")

    def test_rejects_untrusted_result_form_action(self) -> None:
        with self.assertRaisesRegex(ValueError, "전송 주소"):
            parse_result_form_html(
                """
                <form method="POST" action="https://example.com/steal">
                  <input name="secure_Key" value="secret-token" />
                  <input name="enterp_Code" value="0000000000" />
                  <input name="enterp_Name" value="가상운수" />
                  <input name="req_pageCode" value="result" />
                  <input name="req_appCode" value="client" />
                </form>
                """
            )

    def test_parses_summary_counts(self) -> None:
        summary = EtasClientUploader._parse_validation(
            "전송가능 3건\n전송불가 1건",
            expected_total=4,
        )
        self.assertEqual(summary.total, 4)
        self.assertEqual(summary.transferable, 3)
        self.assertEqual(summary.rejected, 1)

    def test_parses_single_row_status(self) -> None:
        summary = EtasClientUploader._parse_validation("전송가능", expected_total=1)
        self.assertEqual(summary.total, 1)
        self.assertEqual(summary.transferable, 1)

    def test_allows_partial_rejection_when_some_files_are_transferable(self) -> None:
        ensure_transmittable(ValidationSummary(total=12, transferable=10, rejected=2))

    def test_rejects_validation_with_no_transferable_files(self) -> None:
        with self.assertRaisesRegex(UiAutomationError, "전송가능 파일이 없어"):
            ensure_transmittable(ValidationSummary(total=2, transferable=0, rejected=2))

    def test_rejects_incomplete_validation_counts(self) -> None:
        with self.assertRaisesRegex(UiAutomationError, "일부 파일의 전송가능 상태"):
            ensure_transmittable(ValidationSummary(total=3, transferable=1, rejected=1))

    def test_parses_transmission_completion_counts(self) -> None:
        summary = EtasClientUploader._parse_transmission(
            "운행기록 자료전송이 완료되었습니다.\n"
            "전체 자료 : 1 건\n"
            "전송 완료 : 0 건\n"
            "전송 제외(실패) : 1 건"
        )
        self.assertIsNotNone(summary)
        self.assertEqual(summary.total, 1)
        self.assertEqual(summary.succeeded, 0)
        self.assertEqual(summary.failed, 1)


class EtasFileDialogTests(unittest.TestCase):
    def test_reads_virtualized_file_count_from_footer(self) -> None:
        self.assertEqual(file_count_from_text("파일 : 342 건"), 342)
        self.assertEqual(file_count_from_text("파일:1건"), 1)
        self.assertIsNone(file_count_from_text("전송 완료 후 대기"))

    def test_accepts_isolated_directory_for_ctrl_a(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            files = [root / "a.TXT", root / "b.TXT"]
            for path in files:
                path.write_bytes(b"txt")
            self.assertEqual(file_selection_directory(files), root.resolve())

    def test_rejects_directory_with_unrelated_file(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            selected = root / "a.TXT"
            selected.write_bytes(b"txt")
            (root / "old.TXT").write_bytes(b"old")
            with self.assertRaisesRegex(ValueError, "이번 작업"):
                file_selection_directory([selected])

    def test_rejects_files_from_different_directories(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            first = root / "first" / "a.TXT"
            second = root / "second" / "b.TXT"
            first.parent.mkdir()
            second.parent.mkdir()
            first.write_bytes(b"a")
            second.write_bytes(b"b")
            with self.assertRaisesRegex(ValueError, "같은 폴더"):
                file_selection_directory([first, second])

    def test_confirms_all_file_names_after_ctrl_a(self) -> None:
        files = [Path("a.TXT"), Path("b.TXT")]
        self.assertTrue(file_dialog_selection_matches('"a" "b"', files))
        self.assertTrue(file_dialog_selection_matches('"a.TXT" "b.TXT"', files))
        self.assertFalse(file_dialog_selection_matches("a.TXT", files))


class JobStoreTests(unittest.TestCase):
    def test_never_persists_credentials_and_recovers_interrupted_job(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            store = JobStore(root)
            record = JobRecord(
                job_id="job-1",
                dtr_file_name="sample.DTR",
                mode=SubmitMode.TRANSMIT,
                state=JobState.CONVERTING,
            )
            _, created = store.create(record)
            self.assertTrue(created)
            _, duplicate_created = store.create(record)
            self.assertFalse(duplicate_created)
            raw = json.loads((root / "job-1.json").read_text(encoding="utf-8"))
            self.assertNotIn("etas_password", raw)
            interrupted = store.mark_interrupted_jobs_stalled()
            self.assertEqual([item.job_id for item in interrupted], ["job-1"])
            recovered = store.get("job-1")
            self.assertEqual(recovered.state, JobState.STALLED)
            self.assertEqual(recovered.error_code, "AGENT_RESTARTED")


class DtrFileReceiverTests(unittest.TestCase):
    def test_receives_verified_file_and_is_idempotent(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            payload = b"sample-dtr-content"
            digest = hashlib.sha256(payload).hexdigest()
            receiver = DtrFileReceiver(root, max_upload_bytes=1024)

            received = receiver.receive(
                file_name="sample.DTR",
                expected_size=len(payload),
                expected_sha256=digest,
                chunks=(payload[:5], payload[5:]),
            )
            self.assertEqual(received.path.read_bytes(), payload)
            self.assertFalse(received.already_existed)
            self.assertEqual(list(root.glob("*.part")), [])

            duplicate = receiver.receive(
                file_name="sample.DTR",
                expected_size=len(payload),
                expected_sha256=digest,
                chunks=(),
            )
            self.assertTrue(duplicate.already_existed)

    def test_hash_mismatch_removes_partial_file(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            receiver = DtrFileReceiver(root, max_upload_bytes=1024)
            with self.assertRaisesRegex(ValueError, "SHA-256"):
                receiver.receive(
                    file_name="sample.DTR",
                    expected_size=3,
                    expected_sha256="0" * 64,
                    chunks=(b"dtr",),
                )
            self.assertEqual(list(root.iterdir()), [])

    def test_rejects_conflicting_existing_file(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / "sample.DTR").write_bytes(b"old")
            receiver = DtrFileReceiver(root, max_upload_bytes=1024)
            with self.assertRaises(FileExistsError):
                receiver.receive(
                    file_name="sample.DTR",
                    expected_size=3,
                    expected_sha256=hashlib.sha256(b"new").hexdigest(),
                    chunks=(b"new",),
                )

    def test_requires_size_and_sha256_metadata(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            receiver = DtrFileReceiver(Path(directory), max_upload_bytes=1024)
            with self.assertRaisesRegex(ValueError, "expected_size"):
                receiver.receive(
                    file_name="sample.DTR",
                    expected_size=0,
                    expected_sha256="0" * 64,
                    chunks=(),
                )
            with self.assertRaisesRegex(ValueError, "64자리"):
                receiver.receive(
                    file_name="sample.DTR",
                    expected_size=3,
                    expected_sha256="invalid",
                    chunks=(b"dtr",),
                )


class PipelineTests(unittest.TestCase):
    def test_purges_stale_orphan_inputs_but_preserves_recent_files(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            dtr = root / "DTR_file"
            itr = root / "ITR_file"
            dtr.mkdir()
            itr.mkdir()
            stale = dtr / "stale.DTR"
            partial = itr / ".stale.tar.gz.id.part"
            recent = dtr / "recent.DTR"
            unrelated = dtr / "keep.txt"
            for item in (stale, partial, recent, unrelated):
                item.write_bytes(b"data")
            old = time.time() - 8 * 24 * 60 * 60
            for item in (stale, partial):
                item.touch()
                os.utime(item, (old, old))
            pipeline = JobPipeline(
                SimpleNamespace(
                    input_dir=dtr,
                    itr_input_dir=itr,
                    state_dir=root / ".agent",
                    input_retention_days=7,
                ),
                converter=object(),
                uploader=object(),
                itr_preparer=object(),
                store=JobStore(root / ".agent" / "jobs"),
            )
            pipeline._purge_stale_inputs()
            self.assertFalse(stale.exists())
            self.assertFalse(partial.exists())
            self.assertTrue(recent.exists())
            self.assertTrue(unrelated.exists())

    def test_validate_only_stops_before_transmit(self) -> None:
        record, uploader = self._run_pipeline(SubmitMode.VALIDATE_ONLY)
        self.assertEqual(record.state, JobState.READY_TO_TRANSMIT)
        self.assertFalse(uploader.transmit_requested)

    def test_transmit_mode_reaches_success(self) -> None:
        record, uploader = self._run_pipeline(SubmitMode.TRANSMIT)
        self.assertEqual(record.state, JobState.SUCCESS)
        self.assertTrue(uploader.transmit_requested)
        self.assertTrue(uploader.closed)

    def test_ten_successes_win_even_with_failed_short_trips(self) -> None:
        record, _ = self._run_pipeline(
            SubmitMode.TRANSMIT,
            transmission_succeeded=10,
            transmission_failed=332,
        )
        self.assertEqual(record.state, JobState.SUCCESS)
        self.assertEqual(record.transmission.failed, 332)

    def test_fewer_than_ten_successes_fail_submission(self) -> None:
        record, _ = self._run_pipeline(
            SubmitMode.TRANSMIT,
            transmission_succeeded=9,
            transmission_failed=333,
        )
        self.assertEqual(record.state, JobState.FAILED)
        self.assertEqual(record.error_code, "ETAS_TRANSMIT_INSUFFICIENT_SUCCESS")
        self.assertEqual(record.transmission.total, 342)
        self.assertEqual(record.transmission.succeeded, 9)

    def test_all_desktop_programs_close_after_processing_failure(self) -> None:
        record, uploader = self._run_pipeline(
            SubmitMode.TRANSMIT,
            conversion_error=True,
        )
        self.assertEqual(record.state, JobState.FAILED)
        self.assertTrue(uploader.closed)

    def test_itr_archive_skips_dtr_converter(self) -> None:
        record, uploader = self._run_pipeline(
            SubmitMode.VALIDATE_ONLY,
            device_type=DeviceType.ITR_100L,
        )
        self.assertEqual(record.state, JobState.READY_TO_TRANSMIT)
        self.assertFalse(uploader.transmit_requested)

    def _run_pipeline(
        self,
        mode: SubmitMode,
        transmission_succeeded: int = 10,
        transmission_failed: int = 0,
        conversion_error: bool = False,
        device_type: DeviceType = DeviceType.ECO_DTG_1000,
    ):
        with tempfile.TemporaryDirectory() as directory:
            cleanup_events = []
            root = Path(directory)
            source = root / ("sample.tar.gz" if device_type is DeviceType.ITR_100L else "sample.DTR")
            source.write_bytes(b"dtr")
            generated = root / "eTAS" / "converted.TXT"
            generated.parent.mkdir()
            generated.write_bytes(b"txt")
            staged = root / "work" / "converted.TXT"
            staged.parent.mkdir()
            staged.write_bytes(b"txt")
            output = OutputFile(
                name=staged.name,
                source_path=str(generated),
                staged_path=str(staged),
                size=staged.stat().st_size,
            )

            class FakeConverter:
                closed = False

                def convert(self, job_id, dtr_path):
                    if conversion_error:
                        raise RuntimeError("conversion failed")
                    return ConversionResult(source=dtr_path, files=(output,))

                def close(self):
                    self.closed = True
                    cleanup_events.append("converter-close")

                def clear_converted_files(self):
                    cleanup_events.append("clear-converted-files")

            class FakeItrPreparer:
                def prepare(self, job_id, archive_path):
                    return ConversionResult(source=archive_path, files=(output,))

            class FakeUploader:
                transmit_requested = False
                received_files = None
                closed = False

                def upload(self, *, files, transmit, on_validation, **kwargs):
                    self.received_files = files
                    self.transmit_requested = transmit
                    summary = ValidationSummary(total=1, transferable=1, rejected=0)
                    on_validation(summary)
                    transmission = (
                        TransmissionSummary(
                            total=transmission_succeeded + transmission_failed,
                            succeeded=transmission_succeeded,
                            failed=transmission_failed,
                            result_url="https://etas.example/result",
                        )
                        if transmit
                        else None
                    )
                    return UploadResult(
                        validation=summary,
                        transmitted=transmit,
                        transmission=transmission,
                    )

                def close(self):
                    self.closed = True
                    cleanup_events.append("uploader-close")

            uploader = FakeUploader()
            store = JobStore(root / ".agent" / "jobs")
            request = JobRequest(
                job_id="job-1",
                dtr_file_name=source.name,
                etas_user="user",
                etas_password="password",
                device_type=device_type,
                mode=mode,
            )
            store.create(
                JobRecord(
                    request.job_id,
                    request.dtr_file_name,
                    mode,
                    device_type=device_type,
                )
            )
            pipeline = JobPipeline(
                SimpleNamespace(input_dir=root, itr_input_dir=root, state_dir=root / ".agent"),
                converter=FakeConverter(),
                uploader=uploader,
                itr_preparer=FakeItrPreparer(),
                store=store,
            )
            with patch("etas_agent.etas_client.terminate_processes") as terminate, patch(
                "etas_agent.pipeline.save_desktop_screenshot"
            ):
                pipeline._process(request)
                terminate.assert_not_called()
            if conversion_error:
                self.assertIsNone(uploader.received_files)
            else:
                self.assertEqual(uploader.received_files, [staged])
            self.assertEqual(pipeline.converter.closed, device_type is DeviceType.ECO_DTG_1000)
            self.assertFalse(source.exists())
            self.assertEqual(
                cleanup_events,
                ["clear-converted-files", "uploader-close", "converter-close"]
                if device_type is DeviceType.ECO_DTG_1000 else ["uploader-close"],
            )
            return store.get(request.job_id), uploader


if __name__ == "__main__":
    unittest.main()
