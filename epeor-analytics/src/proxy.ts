import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';

async function recordPageVisit(request: NextRequest) {
  const pathname = request.nextUrl.pathname;
  const normalizedPath = pathname.toLowerCase().replace(/^\/backend-api(?=\/)/, '');
  const scanMarkers = [
    '/wp-admin', '/wp-login', '/xmlrpc.php', '/.env', '/.git/', '/.svn/',
    '/phpmyadmin', '/pma/', '/cgi-bin/', '/actuator', '/vendor/phpunit/',
    '/server-status', '/.aws/credentials', '/manager/html', '/.ds_store',
    '/composer.json', '/composer.lock', '/config.php', '/backup', '/.docker/',
    '/.ssh/', '/id_rsa', '/debug/default/view', '/solr/admin/',
  ];
  const attackSignatures = [
    '../', '..\\', '%2e%2e', '<script', 'union select', 'information_schema',
    'sleep(', 'benchmark(', 'javascript:', '${jndi:', '/etc/passwd',
    'file://', 'gopher://', 'powershell', 'cmd=',
  ];
  const requestTarget = `${pathname}${request.nextUrl.search}`.toLowerCase();
  const isScanAttempt =
    !pathname.startsWith('/backend-api') &&
    (scanMarkers.some((marker) => normalizedPath.includes(marker)) ||
      attackSignatures.some((signature) => requestTarget.includes(signature)));
  const isStaticAsset = /\.(?:avif|bmp|css|eot|gif|ico|jpe?g|js|map|otf|png|svg|ttf|webp|woff2?)$/i.test(pathname);
  const isNextDataRequest =
    pathname.startsWith('/_next/') ||
    pathname.startsWith('/backend-api/') ||
    pathname === '/favicon.ico' ||
    pathname === '/robots.txt' ||
    pathname === '/sitemap.xml' ||
    isStaticAsset;
  const isClientNavigation =
    request.headers.get('rsc') === '1' ||
    request.headers.has('next-router-prefetch') ||
    request.nextUrl.searchParams.has('_rsc');

  const countPageView = request.method === 'GET' && !isNextDataRequest && !isClientNavigation;
  if (!countPageView && !isScanAttempt) {
    return;
  }

  const backendUrl = (process.env.BACKEND_URL || 'http://127.0.0.1:8000').replace(/\/$/, '');
  try {
    await fetch(`${backendUrl}/api/visitors/track`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        path: pathname,
        user_agent: request.headers.get('user-agent') || '',
        method: request.method,
        count_page_view: countPageView,
        response_status: 0,
        is_scan_attempt: isScanAttempt,
      }),
      signal: AbortSignal.timeout(1000),
      cache: 'no-store',
    });
  } catch {
    // Les statistiques ne doivent pas empêcher l'affichage du site si l'API est indisponible.
  }
}

export async function proxy(request: NextRequest) {
  const pathname = request.nextUrl.pathname;

  await recordPageVisit(request);

  if (pathname.startsWith('/backend-api')) {
    const requestHeaders = new Headers(request.headers);
    requestHeaders.set('ngrok-skip-browser-warning', 'true');

    return NextResponse.next({
      request: { headers: requestHeaders },
    });
  }

  const langParam = request.nextUrl.searchParams.get('lang');
  const hasLangCookie = request.cookies.has('i18nextLng');

  let response = NextResponse.next();

  if (langParam === 'fr' || langParam === 'ar') {
    response.cookies.set('i18nextLng', langParam, { path: '/' });
  } else if (!hasLangCookie) {
    const acceptLanguage = request.headers.get('accept-language') || '';
    const prefersArabic = acceptLanguage.toLowerCase().includes('ar');
    const detectedLang = prefersArabic ? 'ar' : 'fr';
    response.cookies.set('i18nextLng', detectedLang, { path: '/' });
  }

  return response;
}

export const config = {
  matcher: [
    '/((?!_next/static|_next/image|favicon.ico).*)',
  ],
};
