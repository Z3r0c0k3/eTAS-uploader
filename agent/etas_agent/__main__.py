from __future__ import annotations

import argparse
import logging
from pathlib import Path

from .config import AgentConfig
from .grpc_server import serve


def main() -> int:
    parser = argparse.ArgumentParser(description="Windows eTAS upload agent")
    parser.add_argument("--config", type=Path, default=Path("config.toml"))
    parser.add_argument("--log-level", default="INFO")
    args = parser.parse_args()

    logging.basicConfig(
        level=getattr(logging, args.log_level.upper()),
        format="%(asctime)s %(levelname)s %(name)s %(message)s",
    )
    config = AgentConfig.load(args.config)
    config.ensure_directories()
    serve(config)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
