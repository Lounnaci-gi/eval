import http from 'k6/http';
import { sleep } from 'k6';

const BASE_URL = __ENV.BASE_URL || 'http://localhost:8000';

export const options = {
  vus: 1,
  duration: '8s',
};

let authenticated = false;

function inspectCookie(label, response) {
  const jar = http.cookieJar().cookiesForURL(BASE_URL);
  const setCookie = response.headers['Set-Cookie'] || response.headers['set-cookie'];

  console.log(`[${label}] HTTP ${response.status}`);
  console.log(`[${label}] Cookie dans jar : ${!!jar.epeor_session?.length}`);

  if (setCookie) {
    const safeHeader = String(setCookie).replace(
      /epeor_session=[^;]*/gi,
      'epeor_session=<masqué>'
    );
    console.log(`[${label}] Set-Cookie reçu : ${safeHeader}`);
  } else {
    console.log(`[${label}] Aucun Set-Cookie reçu`);
  }
}

export default function () {
  if (!authenticated) {
    const login = http.post(
      `${BASE_URL}/api/auth/login`,
      JSON.stringify({
        username: __ENV.K6_USERNAME,
        password: __ENV.K6_PASSWORD,
      }),
      { headers: { 'Content-Type': 'application/json' } }
    );

    inspectCookie('LOGIN', login);

    if (login.status !== 200) {
      sleep(1);
      return;
    }

    authenticated = true;
  }

  const endpoints = [
    '/api/auth/me',
    '/stats',
    '/search?query=test',
    '/subscribers',
  ];

  for (const endpoint of endpoints) {
    const response = http.get(`${BASE_URL}${endpoint}`);
    inspectCookie(endpoint, response);
  }

  sleep(1);
}
