from __future__ import annotations

import importlib
import logging
import sys
import threading
from concurrent import futures
from pathlib import Path

import grpc

from . import __version__
from .config import AgentConfig
from .file_receiver import DtrFileReceiver, ItrArchiveReceiver
from .models import DeviceType, JobRecord, JobRequest, SubmitMode
from .pipeline import JobPipeline


LOGGER = logging.getLogger(__name__)


def ensure_generated_modules() -> tuple[object, object]:
    agent_root = Path(__file__).resolve().parents[1]
    generated = agent_root / "generated"
    proto = agent_root / "proto" / "etas_agent.proto"
    generated.mkdir(exist_ok=True)
    pb2_file = generated / "etas_agent_pb2.py"
    grpc_file = generated / "etas_agent_pb2_grpc.py"
    generated_schema_is_current = (
        pb2_file.exists()
        and b"original_file_name" in pb2_file.read_bytes()
    )
    if (
        not pb2_file.exists()
        or not grpc_file.exists()
        or not generated_schema_is_current
        or proto.stat().st_mtime_ns > pb2_file.stat().st_mtime_ns
        or proto.stat().st_mtime_ns > grpc_file.stat().st_mtime_ns
    ):
        from grpc_tools import protoc

        result = protoc.main(
            [
                "grpc_tools.protoc",
                f"-I{proto.parent}",
                f"--python_out={generated}",
                f"--grpc_python_out={generated}",
                str(proto),
            ]
        )
        if result != 0:
            raise RuntimeError(f"protobuf 코드 생성 실패: exit={result}")
    if str(generated) not in sys.path:
        sys.path.insert(0, str(generated))
    return importlib.import_module("etas_agent_pb2"), importlib.import_module(
        "etas_agent_pb2_grpc"
    )


def record_to_reply(pb2, record: JobRecord, *, accepted: bool):
    return pb2.JobReply(
        accepted=accepted,
        job_id=record.job_id,
        state=record.state.value,
        created_at=record.created_at,
        updated_at=record.updated_at,
        error_code=record.error_code,
        error_message=record.error_message,
        outputs=[
            pb2.OutputFile(name=item.name, size=item.size, staged_path=item.staged_path)
            for item in record.outputs
        ],
        validation=pb2.ValidationSummary(
            total=record.validation.total,
            transferable=record.validation.transferable,
            rejected=record.validation.rejected,
            raw_status=record.validation.raw_status,
        ),
        transmission=pb2.TransmissionSummary(
            total=record.transmission.total,
            succeeded=record.transmission.succeeded,
            failed=record.transmission.failed,
            raw_status=record.transmission.raw_status,
            result_url=record.transmission.result_url,
            result_form_json=record.transmission.result_form_json,
        ),
    )


def serve(config: AgentConfig) -> None:
    pb2, pb2_grpc = ensure_generated_modules()
    pipeline = JobPipeline(config)
    pipeline.start()
    receiver = DtrFileReceiver(config.input_dir, config.grpc_max_upload_bytes)
    itr_receiver = ItrArchiveReceiver(config.itr_input_dir, config.grpc_max_upload_bytes)
    upload_lock = threading.Lock()

    class Servicer(pb2_grpc.EtasAgentServicer):
        def UploadDtr(self, request_iterator, context):  # noqa: N802
            try:
                iterator = iter(request_iterator)
                first = next(iterator)
                if first.WhichOneof("payload") != "metadata":
                    context.abort(grpc.StatusCode.INVALID_ARGUMENT, "첫 청크는 metadata여야 합니다")
                metadata = first.metadata

                def data_chunks():
                    for chunk in iterator:
                        if chunk.WhichOneof("payload") != "data":
                            raise ValueError("metadata는 첫 청크에 한 번만 전달할 수 있습니다")
                        yield bytes(chunk.data)

                with upload_lock:
                    received = receiver.receive(
                        file_name=metadata.file_name,
                        expected_size=metadata.expected_size,
                        expected_sha256=metadata.sha256,
                        chunks=data_chunks(),
                    )
                return pb2.UploadDtrReply(
                    file_name=received.path.name,
                    size=received.size,
                    sha256=received.sha256,
                    already_existed=received.already_existed,
                )
            except StopIteration:
                context.abort(grpc.StatusCode.INVALID_ARGUMENT, "업로드 스트림이 비어 있습니다")
            except FileExistsError as error:
                context.abort(grpc.StatusCode.ALREADY_EXISTS, str(error))
            except (ValueError, FileNotFoundError) as error:
                context.abort(grpc.StatusCode.INVALID_ARGUMENT, str(error))

        def SubmitJob(self, request, context):  # noqa: N802
            try:
                mode = SubmitMode.TRANSMIT if request.mode == pb2.TRANSMIT else SubmitMode.VALIDATE_ONLY
                record, accepted = pipeline.submit(
                    JobRequest(
                        job_id=request.job_id,
                        dtr_file_name=request.dtr_file_name,
                        etas_user=request.etas_user,
                        etas_password=request.etas_password,
                        device_type=DeviceType(pb2.DeviceType.Name(request.device_type)),
                        original_file_name=request.original_file_name,
                        mode=mode,
                    )
                )
                return record_to_reply(pb2, record, accepted=accepted)
            except (ValueError, FileNotFoundError) as error:
                context.abort(grpc.StatusCode.INVALID_ARGUMENT, str(error))

        def UploadItrArchive(self, request_iterator, context):  # noqa: N802
            try:
                iterator = iter(request_iterator)
                first = next(iterator)
                if first.WhichOneof("payload") != "metadata":
                    context.abort(grpc.StatusCode.INVALID_ARGUMENT, "첫 청크는 metadata여야 합니다")
                metadata = first.metadata

                def data_chunks():
                    for chunk in iterator:
                        if chunk.WhichOneof("payload") != "data":
                            raise ValueError("metadata는 첫 청크에 한 번만 전달할 수 있습니다")
                        yield bytes(chunk.data)

                with upload_lock:
                    received = itr_receiver.receive(
                        file_name=metadata.file_name,
                        expected_size=metadata.expected_size,
                        expected_sha256=metadata.sha256,
                        chunks=data_chunks(),
                    )
                return pb2.UploadItrArchiveReply(
                    file_name=received.path.name,
                    size=received.size,
                    sha256=received.sha256,
                    already_existed=received.already_existed,
                )
            except StopIteration:
                context.abort(grpc.StatusCode.INVALID_ARGUMENT, "업로드 스트림이 비어 있습니다")
            except FileExistsError as error:
                context.abort(grpc.StatusCode.ALREADY_EXISTS, str(error))
            except (ValueError, FileNotFoundError) as error:
                context.abort(grpc.StatusCode.INVALID_ARGUMENT, str(error))

        def GetJob(self, request, context):  # noqa: N802
            try:
                return record_to_reply(pb2, pipeline.get(request.job_id), accepted=False)
            except FileNotFoundError:
                context.abort(grpc.StatusCode.NOT_FOUND, "job_id를 찾을 수 없습니다")
            except ValueError as error:
                context.abort(grpc.StatusCode.INVALID_ARGUMENT, str(error))

        def Health(self, request, context):  # noqa: N802
            return pb2.HealthReply(ok=True, version=__version__)

    server = grpc.server(futures.ThreadPoolExecutor(max_workers=8))
    pb2_grpc.add_EtasAgentServicer_to_server(Servicer(), server)
    if config.grpc_allow_insecure:
        LOGGER.warning("gRPC가 암호화 없이 실행됩니다. 내부 PoC에서만 사용하세요.")
        server.add_insecure_port(config.grpc_bind)
    else:
        credentials = grpc.ssl_server_credentials(
            [
                (
                    config.grpc_server_key.read_bytes(),  # type: ignore[union-attr]
                    config.grpc_server_cert.read_bytes(),  # type: ignore[union-attr]
                )
            ],
            root_certificates=config.grpc_client_ca.read_bytes(),  # type: ignore[union-attr]
            require_client_auth=True,
        )
        server.add_secure_port(config.grpc_bind, credentials)
    server.start()
    LOGGER.info("eTAS Agent listening on %s", config.grpc_bind)
    try:
        server.wait_for_termination()
    finally:
        pipeline.stop()
