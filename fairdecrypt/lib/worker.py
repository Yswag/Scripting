import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import patcher

params = json.loads(os.environ.get("SCRIPTING_QUERY_PARAMETERS", "{}"))
log_path = params.get("log")
result_path = params.get("result")
handle = open(log_path, "w", encoding="utf-8") if log_path else None


def write(line):
    if handle:
        handle.write(line + "\n")
        handle.flush()


try:
    result = patcher.run_job(params["ipa"], params["output"], params["shimdir"], write)
except Exception as problem:
    write("@stage error")
    result = {"ok": False, "failed": [str(problem)]}

if result_path:
    with open(result_path, "w", encoding="utf-8") as output:
        json.dump(result, output, ensure_ascii=False)

if handle:
    handle.close()
