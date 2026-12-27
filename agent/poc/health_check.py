from __future__ import annotations

import argparse
import sys
from pathlib import Path

import grpc


def main() -> int:
    parser = argparse.ArgumentParser(description="eTAS Agent gRPC Health 확인")
    parser.add_argument("--address", default="127.0.0.1:50051")
    args = parser.parse_args()

    generated = Path(__file__).resolve().parents[1] / "generated"
    sys.path.insert(0, str(generated))
    import etas_agent_pb2 as pb2
    import etas_agent_pb2_grpc as pb2_grpc

    with grpc.insecure_channel(args.address) as channel:
        reply = pb2_grpc.EtasAgentStub(channel).Health(pb2.HealthRequest(), timeout=5)
    has_transmission = "transmission" in pb2.JobReply.DESCRIPTOR.fields_by_name
    print(
        f"HEALTH_OK={reply.ok};VERSION={reply.version};"
        f"TRANSMISSION_FIELD={has_transmission}"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
