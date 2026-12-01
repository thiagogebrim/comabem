import argparse
import http.client
import http.server
import json
import re
from threading import Lock
from urllib.parse import urlsplit


GUEST_RPC = {'markets', 'market', 'vendor'}
TESTER_RPC = {
    'account_role', 'select_role', 'mine', 'date_roster', 'save_profile', 'delete_vendor',
    'cancel_vendor_date', 'save_schedule', 'save_date', 'save_titled_opening',
    'remove_market_vendor', 'dashboard', 'set_opening_state', 'vendor_directory',
    'participation_send', 'participation_decide', 'rate', 'report',
}
RPC_PREFIX = '/rest/v1/rpc/circuito_'


def serve():
    parser = argparse.ArgumentParser()
    parser.add_argument('--directory', required=True)
    parser.add_argument('--origin', required=True)
    parser.add_argument('--email', required=True)
    options = parser.parse_args()
    tester = options.email.strip().lower()
    sessions = {}
    lock = Lock()

    class Handler(http.server.SimpleHTTPRequestHandler):
        def __init__(self, *args, **kwargs):
            super().__init__(*args, directory=options.directory, **kwargs)

        def log_request(self, *args):
            pass

        def list_directory(self, path):
            self.send_error(404)
            return None

        def do_GET(self):
            if urlsplit(self.path).path == '/auth/v1/user':
                return self.forward()
            if self.static_path():
                return super().do_GET()
            self.send_error(404)

        def do_HEAD(self):
            if self.static_path():
                return super().do_HEAD()
            self.send_error(404)

        def static_path(self):
            path = urlsplit(self.path).path
            return path in ('/', '/index.html', '/favicon.ico') or path.startswith(('/_expo/', '/assets/'))

        def do_POST(self):
            self.forward()

        def forward(self):
            target = urlsplit(self.path)
            path = target.path
            key = self.headers.get('apikey', '')
            if target.scheme or target.netloc or self.headers.get('Origin') not in (None, options.origin):
                return self.send_error(403)
            if not re.fullmatch(r'sb_publishable_[A-Za-z0-9_-]{10,120}', key):
                return self.send_error(403)
            try:
                length = int(self.headers.get('Content-Length', '0'))
            except ValueError:
                return self.send_error(400)
            if not 0 <= length <= 2_000_000 or self.headers.get('Transfer-Encoding'):
                return self.send_error(413)
            data = self.rfile.read(length) if length else None
            try:
                body = json.loads(data or b'{}')
            except (ValueError, UnicodeError):
                return self.send_error(400)
            if not isinstance(body, dict):
                return self.send_error(400)

            headers = {'apikey': key, 'Content-Type': 'application/json', 'Accept': 'application/json'}
            authorization = self.headers.get('Authorization', '')
            access = authorization.removeprefix('Bearer ') if authorization.startswith('Bearer ') else ''
            with lock:
                authorized = access in sessions
            establishes_session = False
            old_access = None
            if path.startswith(RPC_PREFIX) and not target.query and self.command == 'POST':
                function = path.removeprefix(RPC_PREFIX)
                if function not in GUEST_RPC and (function not in TESTER_RPC or not authorized):
                    return self.send_error(403)
            elif path in ('/auth/v1/otp', '/auth/v1/verify') and not target.query and self.command == 'POST':
                email = body.get('email')
                if not isinstance(email, str) or email.strip().lower() != tester:
                    return self.json_response(403, {'code': 'email_address_not_authorized', 'msg': 'E-mail fora do teste.'})
                if path.endswith('/verify'):
                    token = body.get('token')
                    if not isinstance(token, str) or not re.fullmatch(r'[0-9]{6}', token):
                        return self.send_error(400)
                    data = json.dumps({'email': tester, 'token': token, 'type': 'email'}).encode()
                    establishes_session = True
                else:
                    data = json.dumps({'email': tester, 'create_user': True}).encode()
            elif path == '/auth/v1/token' and target.query == 'grant_type=refresh_token' and self.command == 'POST':
                refresh = body.get('refresh_token')
                with lock:
                    old_access = next((token for token, value in sessions.items() if value == refresh), None)
                if not old_access:
                    return self.send_error(401)
                establishes_session = True
            elif path == '/auth/v1/user' and not target.query and self.command == 'GET' and authorized:
                pass
            elif path == '/auth/v1/logout' and target.query in ('', 'scope=global', 'scope=local') and self.command == 'POST' and authorized:
                old_access = access
            else:
                return self.send_error(404)

            if authorized:
                headers['Authorization'] = authorization
            version = self.headers.get('X-Supabase-Api-Version')
            if version:
                headers['X-Supabase-Api-Version'] = version
            backend = http.client.HTTPConnection('127.0.0.1', 56321, timeout=15)
            try:
                backend.request(self.command, self.path, body=data, headers=headers)
                response = backend.getresponse()
                content, status = response.read(), response.status
            except (OSError, http.client.HTTPException):
                return self.send_error(502)
            finally:
                backend.close()

            if status < 300:
                if establishes_session:
                    try:
                        session = json.loads(content)
                        if session['user']['email'].lower() != tester:
                            return self.send_error(403)
                        new_access, refresh = session['access_token'], session['refresh_token']
                    except (KeyError, TypeError, ValueError):
                        return self.send_error(502)
                    with lock:
                        sessions.pop(old_access, None)
                        sessions[new_access] = refresh
                elif old_access:
                    with lock:
                        sessions.pop(old_access, None)
            self.send_payload(status, content)

        def json_response(self, status, body):
            self.send_payload(status, json.dumps(body).encode())

        def send_payload(self, status, content):
            self.send_response(status)
            self.send_header('Content-Type', 'application/json')
            self.send_header('Cache-Control', 'no-store')
            self.send_header('Content-Length', str(len(content)))
            self.end_headers()
            self.wfile.write(content)

    with http.server.ThreadingHTTPServer(('127.0.0.1', 4323), Handler) as server:
        server.serve_forever()


if __name__ == '__main__':
    serve()
