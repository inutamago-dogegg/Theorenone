"""Local Theorenone bridge. No third-party dependencies."""
import http.client
import json
import os
import sys


def call(method, **arguments):
    """Run one serialized operation. Re-inspect after any transport failure."""
    token = os.environ.get("THEORENONE_SESSION")
    if not token:
        raise RuntimeError("THEORENONE_SESSION を設定してください")
    message = {"token": token, "data": {"method": method, **arguments}}
    connection = http.client.HTTPConnection("127.0.0.1", int(os.environ.get("THEORENONE_PORT", "17846")), timeout=35)
    try:
        connection.request("POST", "/control/run", json.dumps(message, ensure_ascii=False).encode(),
                           {"Content-Type": "application/json", "X-Theorenone": "1"})
        response = connection.getresponse()
        payload = response.read().decode()
        if response.status != 200:
            raise RuntimeError(payload)
        result = json.loads(payload)
        if result.get("error"):
            raise RuntimeError(result["error"])
        return result
    finally:
        connection.close()


if __name__ == "__main__":
    request = {"method": "inspect"}
    if len(sys.argv) > 1:
        with open(sys.argv[1], encoding="utf-8-sig") as file:
            request = json.load(file)
    sys.stdout.buffer.write((json.dumps(call(**request), ensure_ascii=False, indent=2) + "\n").encode())
