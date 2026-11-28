# Throwaway probe (2026-11-26): a local server that logs each hook POST with its receive time.
# Claude Code http hooks pointed at http://127.0.0.1:47811/e. Not run end to end: a hooks file added mid-session
# was not loaded; a new session is needed.
import http.server, json, time, os
LOG = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'events.jsonl')
class H(http.server.BaseHTTPRequestHandler):
    def do_POST(self):
        n = int(self.headers.get('content-length', 0)); body = json.loads(self.rfile.read(n) or b'{}')
        with open(LOG, 'a') as f: f.write(json.dumps({'t': int(time.time()*1000), 'event': body.get('hook_event_name'), 'tool': body.get('tool_name')}) + '\n')
        self.send_response(200); self.send_header('content-type', 'application/json'); self.end_headers(); self.wfile.write(b'{}')
    def log_message(self, *a): pass
http.server.ThreadingHTTPServer(('127.0.0.1', 47811), H).serve_forever()
