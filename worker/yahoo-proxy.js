/**
 * Cloudflare Worker — CORS Proxy Khusus Yahoo Finance (Chart + Top Gainer IDX)
 *
 * Cara Deploy Gratis (tanpa kartu kredit, kuota gratis 100.000 request/hari):
 * 1. Buka https://dash.cloudflare.com -> Workers & Pages -> Create -> Create Worker
 * 2. Pilih worker dti-yahoo-proxy -> Edit code
 * 3. Hapus kode default, tempel seluruh isi file ini -> Save and Deploy
 *
 * Endpoint yang didukung:
 * - GET /?symbol=^JKSE&range=1d&interval=5m   (Chart & Quote Yahoo Finance)
 * - GET /api/chart?symbol=^JKSE&range=1d&interval=5m
 * - GET /api/idx-gainers                      (Top Gainer IDX filter .JK)
 */

const ALLOWED_ORIGIN = '*';
const ALLOWED_RANGES = new Set(['1d', '5d', '1mo', '3mo', '6mo', '1y', '2y', '5y', 'ytd', 'max']);
const ALLOWED_INTERVALS = new Set(['1m', '2m', '5m', '15m', '30m', '60m', '90m', '1h', '1d', '5d', '1wk', '1mo', '3mo']);
const SYMBOL_REGEX = /^[A-Z0-9^._=-]{1,20}$/;

function corsHeaders(extra = {}) {
  return {
    'Access-Control-Allow-Origin': ALLOWED_ORIGIN,
    'Access-Control-Allow-Methods': 'GET, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Access-Control-Max-Age': '86400',
    ...extra
  };
}

function jsonResponse(body, status = 200, cacheSeconds = 0) {
  return new Response(JSON.stringify(body), {
    status,
    headers: corsHeaders({
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': cacheSeconds > 0 ? `public, max-age=${cacheSeconds}, s-maxage=${cacheSeconds}` : 'no-store'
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

export default {
  async fetch(request) {
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: corsHeaders() });
    }

    if (request.method !== 'GET') {
      return jsonResponse({ error: 'Method not allowed' }, 405);
    }

    const reqUrl = new URL(request.url);
    const pathname = reqUrl.pathname;

    // 1. Top Gainer IDX (filter simbol .JK)
    if (pathname === '/api/idx-gainers' || reqUrl.searchParams.get('mode') === 'gainers') {
      const targetPath = '/v1/finance/screener/predefined/saved?formatted=false&lang=en-US&region=ID&scrIds=day_gainers&count=50';
      try {
        const yahooRes = await fetchFromYahoo(targetPath);
        if (!yahooRes || !yahooRes.ok) {
          return jsonResponse({ error: 'Upstream Yahoo Finance screener unavailable' }, 502);
        }
        const data = await yahooRes.json();
        const quotes = data?.finance?.result?.[0]?.quotes || [];
        const gainers = quotes
          .filter((q) => typeof q.symbol === 'string' && q.symbol.endsWith('.JK'))
          .sort((a, b) => (b.regularMarketChangePercent || 0) - (a.regularMarketChangePercent || 0))
          .slice(0, 20)
          .map((q) => ({
            symbol: q.symbol,
            name: q.shortName || q.longName || q.symbol,
            price: q.regularMarketPrice ?? null,
            change: q.regularMarketChange ?? null,
            changePercent: q.regularMarketChangePercent ?? null,
            volume: q.regularMarketVolume ?? null
          }));

        return jsonResponse({
          updatedAt: new Date().toISOString(),
          source: 'yahoo_finance_screener',
          gainers
        }, 200, 60);
      } catch (err) {
        return jsonResponse({ error: 'Screener fetch failed', detail: String(err?.message || err) }, 502);
      }
    }

    // 2. Chart / Quote untuk simbol tertentu (mis. ^JKSE atau ADRO.JK)
    const symbolRaw = (reqUrl.searchParams.get('symbol') || '').trim().toUpperCase();

    if (!symbolRaw) {
      return jsonResponse(
        {
          ok: true,
          service: 'Folk Trader Yahoo Finance Proxy',
          usage: {
            chart: '/?symbol=^JKSE&range=1d&interval=5m',
            idxGainers: '/api/idx-gainers'
          }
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
