import http from 'k6/http';
import { sleep } from 'k6';

const BASE_URL = __ENV.BASE_URL || 'http://localhost:8000';

export const options = {
  vus: 1,
  duration: '12s',
};

let authenticated = false;

export default function () {

  if (!authenticated) {
    const login = http.post(
      `${BASE_URL}/api/auth/login`,
      JSON.stringify({
        username: __ENV.K6_USERNAME,
        password: __ENV.K6_PASSWORD,
      }),
      {
        headers: { 'Content-Type': 'application/json' },
      }
    );

    console.log(`[LOGIN] HTTP ${login.status}`);

    if (login.status !== 200) {
      console.log(`[LOGIN ERROR] ${login.body}`);
      return;
    }

    authenticated = true;
  }

  const cookies = http.cookieJar().cookiesForURL(BASE_URL);
  console.log(`[COOKIE JAR] epeor_session présent : ${!!cookies.epeor_session?.length}`);

  const endpoints = [
    '/api/auth/me',
    '/stats',
    '/search?query=test',
    '/subscribers',
  ];

  for (const endpoint of endpoints) {
    const response = http.get(`${BASE_URL}${endpoint}`);

    console.log(`[${endpoint}] HTTP ${response.status}`);

    if (response.status !== 200) {
      console.log(`[ERREUR ${endpoint}] ${response.body}`);
    }
  }

  sleep(2);
}
