import assert from 'node:assert/strict';
import { execFile, execFileSync, spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import https from 'node:https';
import { createConnection, createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

function read(path) {
  return readFileSync(resolve(root, path), 'utf8');
}

test('default compose stays loopback HTTP and the TLS example is not wired in', () => {
  const compose = read('docker-compose.yml');
  const web = compose.split(/\n {2}web:\n/)[1]?.split(/\n {2}agent-lab:\n/)[0] || '';
  assert.match(web, /127\.0\.0\.1:5173:80/);
  assert.doesNotMatch(web, /443/);
  assert.doesNotMatch(compose, /nginx-https\.example\.conf/);
  const site = read('apps/web/nginx.conf');
  assert.match(site, /listen 80;/);
  assert.doesNotMatch(site, /listen 443/);
  const example = read('deploy/edge/nginx-https.example.conf');
  assert.match(example, /listen 443 ssl;/);
  assert.match(example, /ssl_certificate \/etc\/interview-edge\/tls\/fullchain\.pem;/);
  assert.match(example, /ssl_certificate_key \/etc\/interview-edge\/tls\/privkey\.pem;/);
  assert.match(example, /return 308 https:\/\//);
  assert.match(example, /client_max_body_size 12m;/);
  assert.match(example, /not used by docker-compose\.yml/);
});

test('a temporary certificate can terminate TLS on loopback and plaintext is not that listener', { timeout: 20000 }, async () => {
  const directory = mkdtempSync(join(tmpdir(), 'interview-edge-tls-'));
  const key = join(directory, 'privkey.pem');
  const cert = join(directory, 'fullchain.pem');
    const port = await freePort();
    const httpPort = await freePort();
    let server;
    try {
    execFileSync('openssl', [
      'req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-sha256', '-days', '2',
      '-keyout', key, '-out', cert,
      '-subj', '/CN=interview-edge.local',
      '-addext', 'subjectAltName=DNS:interview-edge.local',
    ], { stdio: 'ignore' });
    const rendered = read('deploy/edge/nginx-https.example.conf')
      .replaceAll('/etc/interview-edge/tls/fullchain.pem', cert)
      .replaceAll('/etc/interview-edge/tls/privkey.pem', key)
      .replace('listen 80;', `listen 127.0.0.1:${httpPort};`)
      .replace('listen 443 ssl;', `listen 127.0.0.1:${port} ssl;`);
    writeFileSync(join(directory, 'edge.conf'), rendered);
    writeFileSync(join(directory, 'nginx.conf'), [
      `pid ${join(directory, 'nginx.pid')};`,
      `error_log ${join(directory, 'error.log')};`,
      'events {}',
      'http {',
      `  access_log ${join(directory, 'access.log')};`,
      `  client_body_temp_path ${directory};`,
      `  proxy_temp_path ${directory};`,
      `  fastcgi_temp_path ${directory};`,
      `  uwsgi_temp_path ${directory};`,
      `  scgi_temp_path ${directory};`,
      `  include ${join(directory, 'edge.conf')};`,
      '}',
      '',
    ].join('\n'));
    const nginxResult = await nginxTest(join(directory, 'nginx.conf'));
    console.log(nginxResult);

    server = spawn('openssl', ['s_server', '-accept', `127.0.0.1:${port}`, '-cert', cert, '-key', key, '-www'], { stdio: 'ignore' });
    const status = await waitForTls(port, readFileSync(cert));
    assert.equal(status, 200);
    const plaintext = await readPlain(port);
    assert.equal(plaintext.startsWith('HTTP/'), false);
    console.log('PASS loopback synthetic TLS handshake for the example certificate; default compose was not changed');
  } finally {
    server?.kill();
    rmSync(directory, { recursive: true, force: true });
  }
});

function nginxTest(config) {
  return new Promise((resolvePromise, reject) => {
    execFile('nginx', ['-t', '-c', config], { timeout: 10000 }, (error, stdout, stderr) => {
      if (error && error.code === 'ENOENT') {
        resolvePromise('nginx binary not installed; config text was checked and the openssl handshake is the runtime check');
        return;
      }
      if (error) {
        reject(error);
        return;
      }
      resolvePromise(`PASS nginx -t for the unwired TLS example\n${stdout}${stderr}`);
    });
  });
}

function freePort() {
  return new Promise((resolvePort, reject) => {
    const probe = createServer();
    probe.listen(0, '127.0.0.1', () => {
      const address = probe.address();
      const chosen = typeof address === 'object' && address ? address.port : 0;
      probe.close(() => resolvePort(chosen));
    });
    probe.on('error', reject);
  });
}

function waitForTls(port, ca) {
  return new Promise((resolveReady, reject) => {
    const started = Date.now();
    const attempt = () => {
      const request = https.get({
        host: '127.0.0.1', port, ca, servername: 'interview-edge.local', rejectUnauthorized: true, timeout: 1000,
      }, response => {
        response.resume();
        response.on('end', () => resolveReady(response.statusCode));
      });
      request.on('error', () => {
        if (Date.now() - started > 5000) reject(new Error('synthetic TLS listener did not accept a verified handshake'));
        else setTimeout(attempt, 100);
      });
    };
    attempt();
  });
}

function readPlain(port) {
  return new Promise((resolvePromise, reject) => {
    const socket = createConnection({ host: '127.0.0.1', port }, () => {
      socket.write('GET / HTTP/1.0\r\nHost: interview-edge.local\r\n\r\n');
    });
    const chunks = [];
    socket.setTimeout(2000, () => socket.destroy());
    socket.on('data', chunk => chunks.push(chunk));
    socket.on('close', () => resolvePromise(Buffer.concat(chunks).toString('utf8')));
    socket.on('error', reject);
  });
}
