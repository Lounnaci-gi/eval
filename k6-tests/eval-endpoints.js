import http from 'k6/http';
import { check, sleep } from 'k6';

import { Trend } from 'k6/metrics';

const BASE_URL = __ENV.BASE_URL || 'http://localhost:8000';

const statsTime = new Trend('stats_duration');
const searchTime = new Trend('search_duration');
const subscribersTime = new Trend('subscribers_duration');

export const options = {
  stages: [
    { duration: '20s', target: 10 },
    { duration: '20s', target: 25 },
    { duration: '20s', target: 50 },
    { duration: '30s', target: 50 },
    { duration: '15s', target: 0 },
  ],

  noCookiesReset: true,

  thresholds: {
    http_req_failed: ['rate<0.05'],
    stats_duration: ['p(95)<3000'],
    search_duration: ['p(95)<3000'],
    subscribers_duration: ['p(95)<3000'],
  },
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

    if (login.status !== 200) {
      sleep(2);
      return;
    }

    authenticated = true;
  }

  let response = http.get(`${BASE_URL}/stats`, {
    tags: { endpoint: 'stats' },
  });
  statsTime.add(response.timings.duration);
  check(response, { 'Stats accessibles': r => r.status === 200 });

  sleep(1);

  response = http.get(
    `${BASE_URL}/search?query=${encodeURIComponent(__ENV.SEARCH_QUERY || 'test')}`,
    { tags: { endpoint: 'search' } }
  );
  searchTime.add(response.timings.duration);
  check(response, { 'Recherche accessible': r => r.status === 200 });

  sleep(1);

  response = http.get(`${BASE_URL}/subscribers`, {
    tags: { endpoint: 'subscribers' },
  });
  subscribersTime.add(response.timings.duration);
  check(response, { 'Abonnés accessibles': r => r.status === 200 });

  sleep(2);
}