/**
 * Cloudflare Worker — CORS Proxy Khusus Yahoo Finance (v8/finance/chart)
 *
 * Cara Deploy Gratis (tanpa kartu kredit, kuota gratis 100.000 request/hari):
 * 1. Buka https://dash.cloudflare.com -> Workers & Pages -> Create -> Create Worker
 * 2. Beri nama (misal: dti-yahoo-proxy) -> Deploy -> Edit code
 * 3. Hapus kode default, tempel seluruh isi file ini -> Save and Deploy
 * 4. Salin URL worker Anda (misal: https://dti-yahoo-proxy.username.workers.dev)
 * 5. Tempel URL tersebut ke YAHOO_PROXY_URL di file js/config.js
 *
 * Keamanan: Proxy ini HANYA mengizinkan GET ke:
 * - /v8/finance/chart/ milik query1/query2.finance.yahoo.com (?symbol=...)
 * - /logos/companies/<TICKER>.png milik assets.stockbit.com (?logo=...)
 * (bukan open proxy).
 */

const ALLOWED_ORIGIN = '*'; // Bisa diganti ke 'https://username.github.io' agar lebih ketat
const ALLOWED_RANGES = new Set(['1d', '5d', '1mo', '3mo', '6mo', '1y', '2y', '5y', 'ytd', 'max']);
const ALLOWED_INTERVALS = new Set(['1m', '2m', '5m', '15m', '30m', '60m', '90m', '1h', '1d', '5d', '1wk', '1mo', '3mo']);
const SYMBOL_REGEX = /^[A-Z0-9^._=-]{1,20}$/;
const LOGO_CODE_REGEX = /^[A-Z0-9]{1,10}$/;
const STOCKBIT_LOGO_BASE = 'https://assets.stockbit.com/logos/companies/';

function corsHeaders(extra = {}) {
  return {
    'Access-Control-Allow-Origin': ALLOWED_ORIGIN,
    'Access-Control-Allow-Methods': 'GET, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Access-Control-Max-Age': '86400',
    'Cross-Origin-Resource-Policy': 'cross-origin',
    ...extra
  };
}

function jsonResponse(body, status = 200, cacheSeconds = 0) {
  return new Response(JSON.stringify(body), {
    status,
    headers: corsHeaders({
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': cacheSeconds > 0 ? `public, max-age=${cacheSeconds}` : 'no-store'
    })
  });
}

async function fetchFromYahoo(pathAndQuery) {
  const hosts = ['query1.finance.yahoo.com', 'query2.finance.yahoo.com'];
  let lastResponse = null;

  for (const host of hosts) {
    const targetUrl = `https://${host}${pathAndQuery}`;
    const res = await fetch(targetUrl, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
        'Accept': 'application/json, text/plain, */*',
        'Accept-Language': 'en-US,en;q=0.9'
      },
      cf: { cacheTtl: 30, cacheEverything: true }
    });

    if (res.ok || (res.status < 500 && res.status !== 429)) {
      return res;
    }
    lastResponse = res;
  }

  return lastResponse;
}

async function handleStockbitLogo(codeRaw) {
  const code = (codeRaw || '').trim().toUpperCase();
  if (!LOGO_CODE_REGEX.test(code)) {
    return jsonResponse({ error: 'Invalid logo code format' }, 400);
  }

  const targetUrl = `${STOCKBIT_LOGO_BASE}${encodeURIComponent(code)}.png`;
  const res = await fetch(targetUrl, {
    headers: {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
      'Accept': 'image/png,image/webp,image/avif,image/*,*/*;q=0.8'
    },
    cf: { cacheTtl: 86400, cacheEverything: true }
  });

  if (!res.ok) {
    return jsonResponse({ error: `Logo upstream HTTP ${res.status}` }, res.status === 404 ? 404 : 502);
  }

  const contentType = (res.headers.get('Content-Type') || '').toLowerCase();
  if (!contentType.startsWith('image/')) {
    return jsonResponse({ error: 'Upstream response is not an image' }, 502);
  }

  return new Response(res.body, {
    status: 200,
    headers: corsHeaders({
      'Content-Type': contentType,
      'Cache-Control': 'public, max-age=86400, s-maxage=86400'
    })
  });
}

export default {
  async fetch(request) {
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: corsHeaders() });
    }

    if (request.method !== 'GET') {
      return jsonResponse({ error: 'Method not allowed' }, 405);
    }

    const reqUrl = new URL(request.url);
    const logoParam = reqUrl.searchParams.get('logo');
    if (logoParam !== null) {
      try {
        return await handleStockbitLogo(logoParam);
      } catch (err) {
        return jsonResponse({ error: 'Logo proxy fetch failed', detail: String(err?.message || err) }, 502);
      }
    }

    const symbolRaw = (reqUrl.searchParams.get('symbol') || '').trim().toUpperCase();

    if (!symbolRaw) {
      return jsonResponse(
        {
          ok: true,
          service: 'Folk Trader Yahoo Finance & Logo CORS Proxy',
          usage: '/?symbol=ADRO.JK&range=1mo&interval=1d',
          logo_usage: '/?logo=BBCA'
        },
        200,
        60
      );
    }

    if (!SYMBOL_REGEX.test(symbolRaw)) {
      return jsonResponse({ error: 'Invalid symbol format' }, 400);
    }

    const intervalRaw = (reqUrl.searchParams.get('interval') || '1d').trim();
    const interval = ALLOWED_INTERVALS.has(intervalRaw) ? intervalRaw : '1d';

    const params = new URLSearchParams({
      interval,
      includePrePost: 'false',
      events: 'div,splits'
    });

    const period1 = reqUrl.searchParams.get('period1');
    const period2 = reqUrl.searchParams.get('period2');

    if (period1 && period2 && /^\d+$/.test(period1) && /^\d+$/.test(period2)) {
      params.set('period1', period1);
      params.set('period2', period2);
    } else {
      const rangeRaw = (reqUrl.searchParams.get('range') || '1mo').trim();
      params.set('range', ALLOWED_RANGES.has(rangeRaw) ? rangeRaw : '1mo');
    }

    const pathAndQuery = `/v8/finance/chart/${encodeURIComponent(symbolRaw)}?${params.toString()}`;

    try {
      const yahooRes = await fetchFromYahoo(pathAndQuery);
      if (!yahooRes) {
        return jsonResponse({ error: 'Upstream Yahoo Finance unavailable' }, 502);
      }

      const body = await yahooRes.text();
      return new Response(body, {
        status: yahooRes.status,
        headers: corsHeaders({
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': yahooRes.ok ? 'public, max-age=30, s-maxage=30' : 'no-store'
        })
      });
    } catch (err) {
      return jsonResponse({ error: 'Proxy fetch failed', detail: String(err?.message || err) }, 502);
    }
  }
};
