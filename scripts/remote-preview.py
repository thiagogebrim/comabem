import http.client
import http.server
from http.cookies import CookieError, SimpleCookie
import json
import os
import secrets
import time
import re
import sys
from urllib.parse import urlsplit

# Dedicated isolated Supabase test stack. Never point this at production.
host, port = '127.0.0.1', 4320
public_origin, directory = sys.argv[1:]
test_code = os.environ.get('EVENTOS_REMOTE_TEST_CODE', '')
if test_code and not re.fullmatch(r'[0-9]{6}', test_code):
    raise SystemExit('EVENTOS_REMOTE_TEST_CODE must be six digits.')

backend_paths = {
    '/auth/v1/otp', '/auth/v1/verify', '/auth/v1/token', '/auth/v1/user', '/auth/v1/logout',
    '/rest/v1/municipalities', '/functions/v1/delete-account', '/functions/v1/instagram-avatar',
}

class Preview(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=directory, **kwargs)

    def do_GET(self):
        if self.path.startswith(('/auth/', '/rest/', '/functions/')):
            self.forward()
        else:
            super().do_GET()

    def do_POST(self):
        self.forward()

    def forward(self):
        target = urlsplit(self.path)
        if target.netloc or target.scheme:
            return self.send_error(400)
        if target.path not in backend_paths and not re.fullmatch(r'/rest/v1/rpc/[a-z_]+', target.path):
            return self.send_error(404)
        if self.headers.get('Origin') not in (None, public_origin):
            return self.send_error(403)
        try:
            length = int(self.headers.get('Content-Length', '0'))
        except ValueError:
            return self.send_error(400)
        if not 0 <= length <= 4_000_000:
            return self.send_error(413)
        forwarded = {'authorization', 'apikey', 'content-type', 'accept', 'prefer', 'x-client-info', 'x-supabase-api-version'}
        headers = {key: value for key, value in self.headers.items() if key.lower() in forwarded}
        if target.path == '/functions/v1/delete-account':
            headers['Origin'] = 'http://127.0.0.1:4317'
        data = self.rfile.read(length) if length else None
        cookie_header = None
        try:
            if test_code and target.path in {'/auth/v1/verify', '/auth/v1/otp'}:
                if self.command != 'POST' or target.path != '/auth/v1/verify':
                    return self.send_error(404)
                try:
                    payload = json.loads(data or b'{}')
                    token = payload.get('token') if isinstance(payload, dict) else None
                except (ValueError, TypeError):
                    token = None
                if not isinstance(token, str) or not token.isascii() or not secrets.compare_digest(token, test_code):
                    return self.send_json(400, {'code': 'otp_expired', 'msg': 'Código de teste inválido.'})
                browser_id = self.browser_id()
                alias = f'eventos-test-{browser_id}@example.net'
                status, _, body = call(55321, 'POST', '/auth/v1/otp',
                    json.dumps({'email': alias, 'create_user': True}).encode(), headers)
                if status >= 400:
                    return self.send_payload(status, {'Content-Type': 'application/json'}, body)
                otp = find_code(alias)
                if not otp:
                    return self.send_json(502, {'msg': 'O código de teste não pôde ser confirmado.'})
                data = json.dumps({'email': alias, 'token': otp, 'type': 'email'}).encode()
                cookie_header = f'eventos_test_browser={browser_id}; Path=/; Max-Age=2592000; Secure; HttpOnly; SameSite=Strict'
            status, response_headers, payload = call(55321, self.command, self.path, data, headers)
        except (OSError, http.client.HTTPException, ValueError, KeyError):
            return self.send_error(502)
        self.send_payload(status, response_headers, payload, cookie_header if status < 400 else None)

    def browser_id(self):
        try:
            cookies = SimpleCookie(self.headers.get('Cookie', ''))
            value = cookies['eventos_test_browser'].value if 'eventos_test_browser' in cookies else ''
        except CookieError:
            value = ''
        return value if re.fullmatch(r'[a-f0-9]{32}', value) else secrets.token_hex(16)

    def send_json(self, status, payload):
        self.send_payload(status, {'Content-Type': 'application/json'}, json.dumps(payload).encode())

    def send_payload(self, status, headers, payload, cookie_header=None):
        self.send_response(status)
        for key in ('Content-Type', 'Content-Range', 'X-Supabase-Api-Version'):
            if headers.get(key):
                self.send_header(key, headers[key])
        if cookie_header:
            self.send_header('Set-Cookie', cookie_header)
        self.send_header('Cache-Control', 'no-store')
        self.send_header('Content-Length', str(len(payload)))
        self.end_headers()
        self.wfile.write(payload)

def call(port, method, path, data=None, headers=None):
    server = http.client.HTTPConnection('127.0.0.1', port, timeout=15)
    try:
        server.request(method, path, data, headers or {})
        response = server.getresponse()
        return response.status, {key.title(): value for key, value in response.getheaders()}, response.read()
    finally:
        server.close()


def find_code(alias):
    for attempt in range(10):
        status, _, body = call(55324, 'GET', '/api/v1/messages')
        if status == 200:
            for message in json.loads(body).get('messages', []):
                if not any(recipient.get('Address') == alias for recipient in message['To']):
                    continue
                status, _, body = call(55324, 'GET', '/api/v1/message/' + message['ID'])
                if status == 200:
                    email = json.loads(body)
                    code = re.search(r'(?<!\d)\d{6}(?!\d)', email.get('Text') or email.get('HTML') or '')
                    if code:
                        return code[0]
        time.sleep(.3)
    return None


if __name__ == '__main__':
    http.server.ThreadingHTTPServer((host, port), Preview).serve_forever()
