"""让 pytest 门禁实际执行本仓库的 Node.js 回归测试，并做 Android 编译检查。"""

import os
import shutil
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SUITES = [
    "tests/playback.test.mjs",
    "tests/security.test.mjs",
    "tests/android-client.test.mjs",
    "tests/relay.test.mjs",
]


def test_required_client_modules_exist():
    required = [
        "common/app/startup-scheduler.uts",
        "common/http/error-message.uts",
        "common/ui/list-state.uts",
        "tests/android-client.test.mjs",
    ]
    missing = [path for path in required if not (ROOT / path).is_file()]
    assert missing == [], "缺少实施依赖文件: " + ", ".join(missing)


def test_node_client_suites():
    node = shutil.which("node")
    assert node is not None, "需要 Node.js 才能运行客户端回归测试"
    result = subprocess.run(
        [node, "--test", *SUITES],
        cwd=ROOT,
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
    )
    if result.returncode != 0:
        sys.stderr.write(result.stdout or "")
        sys.stderr.write(result.stderr or "")
    assert result.returncode == 0, (result.stdout or "") + (result.stderr or "")


def _hbuilderx_cli():
    env_cli = os.environ.get("HBUILDERX_CLI")
    # PATH 上的 cli 可能指向 Alpha 版，优先使用已验证可编译本工程的正式版。
    candidates = [
        env_cli,
        r"D:\install\HBuilderX\cli.exe",
        r"C:\Program Files\HBuilderX\cli.exe",
        shutil.which("cli"),
    ]
    for path in candidates:
        if path and Path(path).is_file():
            return path
    return None


def test_android_uts_compile():
    cli = _hbuilderx_cli()
    assert cli is not None, "需要 HBuilderX CLI 才能执行 Android 编译门禁"
    opened = subprocess.run(
        [cli, "project", "open", "--path", str(ROOT)],
        cwd=ROOT,
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
    )
    assert opened.returncode == 0, (opened.stdout or "") + (opened.stderr or "")
    compiled = subprocess.run(
        [cli, "launch", "app-android", "--project", str(ROOT), "--compile", "true"],
        cwd=ROOT,
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
        timeout=300,
    )
    output = (compiled.stdout or "") + (compiled.stderr or "")
    if compiled.returncode != 0 or "编译成功" not in output:
        sys.stderr.write(output)
    assert compiled.returncode == 0, output
    assert "编译成功" in output, output
