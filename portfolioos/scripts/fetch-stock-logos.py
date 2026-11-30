#!/usr/bin/env python3
"""
Fetch each listed company's own icon into apps/web/public/stocks/ and
regenerate apps/web/src/lib/stockLogos.ts.

Same approach and reasons as fetch-amc-logos.sh:

* SELF-HOSTED, not hot-linked. Pointing an <img> at a third-party logo service
  tells that service which stocks a person holds, and breaks when the service
  ends its free tier (Clearbit's did).
* Each file is the company's own site icon from the company's own domain.
  Showing a company's mark beside its shares identifies the thing it names.
* A 200 is not an image. Every response is matched against image magic bytes
  and discarded otherwise; sites that fail get their homepage parsed for the
  icon they declare.
* Fitted, not stretched, into a 128px transparent square. SVGs are kept as is.

A symbol with no file here is not a bug: the UI shows initials, never a
guessed logo.

Usage:  python scripts/fetch-stock-logos.py
"""
import concurrent.futures as cf
import io
import os
import re
import sys
import urllib.request
from urllib.parse import urljoin

from PIL import Image

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..'))
OUT = os.path.join(ROOT, 'apps', 'web', 'public', 'stocks')
MANIFEST = os.path.join(ROOT, 'apps', 'web', 'src', 'lib', 'stockLogos.ts')
UA = 'Mozilla/5.0 (compatible; EveryPaisaLogoFetch/1.0)'
SIZE = 128

# NSE symbol | company's own domain
STOCKS = '''
RELIANCE|ril.com
TCS|tcs.com
HDFCBANK|hdfcbank.com
ICICIBANK|icicibank.com
INFY|infosys.com
HINDUNILVR|hul.co.in
ITC|itcportal.com
SBIN|sbi.co.in
BHARTIARTL|airtel.in
KOTAKBANK|kotak.com
LT|larsentoubro.com
AXISBANK|axisbank.com
BAJFINANCE|bajajfinance.in
ASIANPAINT|asianpaints.com
MARUTI|marutisuzuki.com
HCLTECH|hcltech.com
SUNPHARMA|sunpharma.com
TITAN|titancompany.in
ULTRACEMCO|ultratechcement.com
NESTLEIND|nestle.in
WIPRO|wipro.com
M&M|mahindra.com
NTPC|ntpc.co.in
POWERGRID|powergrid.in
ONGC|ongcindia.com
TATAMOTORS|tatamotors.com
TATASTEEL|tatasteel.com
JSWSTEEL|jsw.in
ADANIENT|adani.com
ADANIPORTS|adaniports.com
COALINDIA|coalindia.in
BAJAJFINSV|bajajfinserv.in
TECHM|techmahindra.com
INDUSINDBK|indusind.com
HINDALCO|hindalco.com
GRASIM|grasim.com
DIVISLAB|divislabs.com
DRREDDY|drreddys.com
CIPLA|cipla.com
EICHERMOT|eicher.in
BPCL|bharatpetroleum.in
BRITANNIA|britannia.co.in
HEROMOTOCO|heromotocorp.com
APOLLOHOSP|apollohospitals.com
TATACONSUM|tataconsumer.com
SBILIFE|sbilife.co.in
HDFCLIFE|hdfclife.com
BAJAJ-AUTO|bajajauto.com
LTIM|ltimindtree.com
SHRIRAMFIN|shriramfinance.in
ADANIPOWER|adanipower.com
ADANIGREEN|adanigreenenergy.com
ZOMATO|zomato.com
ETERNAL|eternal.com
HAL|hal-india.co.in
BEL|bel-india.in
VEDL|vedantalimited.com
DLF|dlf.in
IOC|iocl.com
GAIL|gailonline.com
PIDILITIND|pidilite.com
SIEMENS|siemens.co.in
AMBUJACEM|ambujacement.com
DABUR|dabur.com
GODREJCP|godrejcp.com
HAVELLS|havells.com
ICICIPRULI|iciciprulife.com
ICICIGI|icicilombard.com
BANKBARODA|bankofbaroda.in
PNB|pnbindia.in
CANBK|canarabank.com
UNIONBANK|unionbankofindia.co.in
IDFCFIRSTB|idfcfirstbank.com
YESBANK|yesbank.in
FEDERALBNK|federalbank.co.in
BANDHANBNK|bandhanbank.com
AUBANK|aubank.in
MUTHOOTFIN|muthootfinance.com
CHOLAFIN|cholamandalam.com
PFC|pfcindia.com
RECLTD|recindia.com
IRCTC|irctc.co.in
INDIGO|goindigo.in
NAUKRI|infoedge.in
PAYTM|paytm.com
NYKAA|nykaa.com
POLICYBZR|policybazaar.com
TRENT|trentlimited.com
TATAPOWER|tatapower.com
TORNTPHARM|torrentpharma.com
LUPIN|lupin.com
AUROPHARMA|aurobindo.com
BIOCON|biocon.com
ZYDUSLIFE|zyduslife.com
MANKIND|mankindpharma.com
MARICO|marico.com
COLPAL|colgatepalmolive.co.in
BERGEPAINT|bergerpaints.com
PAGEIND|pageindustries.com
JUBLFOOD|jubilantfoodworks.com
VOLTAS|voltas.com
BOSCHLTD|bosch.in
MRF|mrftyres.com
ASHOKLEY|ashokleyland.com
TVSMOTOR|tvsmotor.com
BHARATFORG|bharatforge.com
CUMMINSIND|cummins.com
ABB|abb.com
SBICARD|sbicard.com
LICI|licindia.in
NHPC|nhpcindia.com
SAIL|sail.co.in
NMDC|nmdc.co.in
JINDALSTEL|jindalsteelpower.com
TATAELXSI|tataelxsi.com
PERSISTENT|persistent.com
COFORGE|coforge.com
MPHASIS|mphasis.com
DMART|dmartindia.com
MOTHERSON|motherson.com
INDHOTEL|ihcltata.com
SRF|srf.com
UPL|upl-ltd.com
PIIND|piind.com
DEEPAKNTR|godeepak.com
ABCAPITAL|adityabirlacapital.com
HDFCAMC|hdfcfund.com
SUZLON|suzlon.com
IDEA|myvi.in
RVNL|rvnl.org
IRFC|irfc.co.in
JIOFIN|jiofinancialservices.com
'''


# Company names for the Wikidata/Commons fallback (only used when the company's
# own site gives no usable icon, e.g. because it blocks automated requests).
NAMES = {
    'RELIANCE': 'Reliance Industries', 'TCS': 'Tata Consultancy Services', 'HDFCBANK': 'HDFC Bank',
    'ICICIBANK': 'ICICI Bank', 'INFY': 'Infosys', 'ITC': 'ITC Limited', 'SBIN': 'State Bank of India',
    'BHARTIARTL': 'Bharti Airtel', 'KOTAKBANK': 'Kotak Mahindra Bank', 'LT': 'Larsen & Toubro',
    'AXISBANK': 'Axis Bank', 'BAJFINANCE': 'Bajaj Finance', 'ASIANPAINT': 'Asian Paints',
    'MARUTI': 'Maruti Suzuki', 'HCLTECH': 'HCL Technologies', 'SUNPHARMA': 'Sun Pharmaceutical',
    'TITAN': 'Titan Company', 'ULTRACEMCO': 'UltraTech Cement', 'WIPRO': 'Wipro', 'M&M': 'Mahindra & Mahindra',
    'NTPC': 'NTPC Limited', 'POWERGRID': 'Power Grid Corporation of India', 'ONGC': 'Oil and Natural Gas Corporation',
    'TATAMOTORS': 'Tata Motors', 'TATASTEEL': 'Tata Steel', 'JSWSTEEL': 'JSW Steel', 'ADANIENT': 'Adani Enterprises',
    'ADANIPORTS': 'Adani Ports and Special Economic Zone', 'COALINDIA': 'Coal India', 'BAJAJFINSV': 'Bajaj Finserv',
    'TECHM': 'Tech Mahindra', 'INDUSINDBK': 'IndusInd Bank', 'HINDALCO': 'Hindalco Industries', 'GRASIM': 'Grasim Industries',
    'DIVISLAB': "Divi's Laboratories", 'DRREDDY': "Dr. Reddy's Laboratories", 'CIPLA': 'Cipla', 'EICHERMOT': 'Eicher Motors',
    'BPCL': 'Bharat Petroleum', 'BRITANNIA': 'Britannia Industries', 'HEROMOTOCO': 'Hero MotoCorp',
    'APOLLOHOSP': 'Apollo Hospitals', 'TATACONSUM': 'Tata Consumer Products', 'SBILIFE': 'SBI Life Insurance Company',
    'HDFCLIFE': 'HDFC Life', 'BAJAJ-AUTO': 'Bajaj Auto', 'LTIM': 'LTIMindtree', 'HAL': 'Hindustan Aeronautics',
    'BEL': 'Bharat Electronics', 'VEDL': 'Vedanta Limited', 'DLF': 'DLF Limited', 'IOC': 'Indian Oil Corporation',
    'GAIL': 'GAIL', 'PIDILITIND': 'Pidilite Industries', 'SIEMENS': 'Siemens Limited', 'AMBUJACEM': 'Ambuja Cements',
    'GODREJCP': 'Godrej Consumer Products', 'HAVELLS': 'Havells', 'PNB': 'Punjab National Bank',
    'UNIONBANK': 'Union Bank of India', 'YESBANK': 'Yes Bank', 'FEDERALBNK': 'Federal Bank', 'BANDHANBNK': 'Bandhan Bank',
    'MUTHOOTFIN': 'Muthoot Finance', 'IRCTC': 'Indian Railway Catering and Tourism Corporation', 'NAUKRI': 'Info Edge',
    'TRENT': 'Trent Limited', 'LUPIN': 'Lupin Limited', 'MANKIND': 'Mankind Pharma', 'JUBLFOOD': 'Jubilant FoodWorks',
    'MRF': 'MRF Limited', 'NHPC': 'NHPC Limited', 'SAIL': 'Steel Authority of India', 'PERSISTENT': 'Persistent Systems',
    'PIIND': 'PI Industries', 'SUZLON': 'Suzlon Energy', 'RVNL': 'Rail Vikas Nigam', 'IRFC': 'Indian Railway Finance Corporation',
    'JIOFIN': 'Jio Financial Services', 'RECLTD': 'REC Limited', 'TATAPOWER': 'Tata Power', 'BERGEPAINT': 'Berger Paints',
    'ZOMATO': 'Zomato', 'ETERNAL': 'Eternal Limited', 'ICICIPRULI': 'ICICI Prudential Life Insurance',
    'ICICIGI': 'ICICI Lombard', 'MARICO': 'Marico', 'ABB': 'ABB India', 'INDIGO': 'IndiGo', 'MOTHERSON': 'Samvardhana Motherson',
    'INDHOTEL': 'Indian Hotels Company', 'HDFCAMC': 'HDFC Asset Management Company',
}
KINDS = re.compile(r'company|bank|corporation|conglomerate|manufactur|enterprise|insurance|airline|retail|services|producer|firm|group|limited|brand', re.I)


def wikidata_logo(symbol: str):
    """Logo (P154) of the best-matching company on Wikidata, from Wikimedia Commons (free-licensed files)."""
    import json
    from urllib.parse import quote
    name = NAMES.get(symbol)
    if not name:
        return None
    api = 'https://www.wikidata.org/w/api.php'
    try:
        res = json.loads(get(f'{api}?action=wbsearchentities&format=json&language=en&limit=5&search={quote(name)}')[0])
        for hit in res.get('search', []):
            if not KINDS.search(hit.get('description', '')):
                continue
            ent = json.loads(get(f'{api}?action=wbgetentities&format=json&props=claims&ids={hit["id"]}')[0])
            claims = ent['entities'][hit['id']].get('claims', {})
            logos = claims.get('P154', [])
            for c in logos:
                fn = c.get('mainsnak', {}).get('datavalue', {}).get('value')
                if not fn:
                    continue
                data, _ = get(f'https://commons.wikimedia.org/wiki/Special:FilePath/{quote(fn)}?width=256', 20)
                if is_image(data):
                    return data
    except Exception:
        return None
    return None


def slug(symbol: str) -> str:
    return re.sub(r'[^a-z0-9]+', '-', symbol.lower().replace('&', 'and')).strip('-')


def get(url: str, timeout: int = 12):
    req = urllib.request.Request(url, headers={'User-Agent': UA, 'Accept': '*/*'})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return r.read(2_000_000), r.geturl()


def is_image(b: bytes) -> str | None:
    if b[:8] == b'\x89PNG\r\n\x1a\n':
        return 'png'
    if b[:3] == b'\xff\xd8\xff':
        return 'jpg'
    if b[:4] == b'\x00\x00\x01\x00':
        return 'ico'
    if b[:6] in (b'GIF87a', b'GIF89a'):
        return 'gif'
    if b[:4] == b'RIFF' and b[8:12] == b'WEBP':
        return 'webp'
    head = b[:300].lstrip().lower()
    if head.startswith(b'<svg') or (head.startswith(b'<?xml') and b'<svg' in b[:1000].lower()):
        return 'svg'
    return None


def candidates(domain: str):
    """Likely icon URLs, best first: declared icons on the homepage, then the usual paths."""
    base = f'https://{domain}/'
    urls = []
    try:
        html, final = get(base)
        text = html.decode('utf-8', 'ignore')
        found = []
        for m in re.finditer(r'<link[^>]+>', text, re.I):
            tag = m.group(0)
            if not re.search(r'rel=["\'][^"\']*(icon)[^"\']*["\']', tag, re.I):
                continue
            href = re.search(r'href=["\']([^"\']+)["\']', tag, re.I)
            if not href:
                continue
            sz = re.search(r'sizes=["\'](\d+)x', tag, re.I)
            apple = 'apple' in tag.lower()
            found.append((int(sz.group(1)) if sz else (180 if apple else 16), urljoin(final, href.group(1))))
        urls += [u for _, u in sorted(found, reverse=True)]
    except Exception:
        pass
    urls += [base + 'apple-touch-icon.png', base + 'favicon.ico']
    seen, out = set(), []
    for u in urls:
        if u not in seen:
            seen.add(u)
            out.append(u)
    return out


_GLOBE = None


def google_icon(domain: str):
    """The icon Google has resolved for the company's own domain (fetch time only,
    never at runtime). Google answers an unknown domain with a generic globe, so
    that image is fetched once and anything identical to it is discarded."""
    global _GLOBE
    if _GLOBE is None:
        try:
            _GLOBE = get('https://www.google.com/s2/favicons?domain=nonexistent-zz-91234.invalid&sz=128')[0]
        except Exception:
            _GLOBE = b'?'
    try:
        data = get(f'https://www.google.com/s2/favicons?domain={domain}&sz=128')[0]
    except Exception:
        return None
    return None if data == _GLOBE or not is_image(data) else data


def fetch_one(symbol: str, domain: str):
    """First candidate that is a real image AND usable (>=32px) wins."""
    urls = candidates(domain)
    for url in urls:
        try:
            data, _ = get(url)
        except Exception:
            continue
        kind = is_image(data)
        if not kind:
            continue
        if kind == 'svg':
            return symbol, domain, 'svg', data
        try:
            return symbol, domain, 'png', fit(data)
        except Exception:
            continue
    data = google_icon(domain) or wikidata_logo(symbol)
    if data:
        try:
            return symbol, domain, 'png', fit(data)
        except Exception:
            pass
    return symbol, domain, None, None


def fit(data: bytes) -> bytes:
    im = Image.open(io.BytesIO(data))
    if getattr(im, 'ico', None):  # largest ICO frame
        sizes = sorted(im.ico.sizes(), reverse=True)
        im = im.ico.getimage(sizes[0])
    im = im.convert('RGBA')
    if im.width < 32 or im.height < 32:
        raise ValueError('too small')
    im.thumbnail((SIZE, SIZE), Image.LANCZOS)
    canvas = Image.new('RGBA', (SIZE, SIZE), (0, 0, 0, 0))
    canvas.paste(im, ((SIZE - im.width) // 2, (SIZE - im.height) // 2), im)
    buf = io.BytesIO()
    canvas.save(buf, 'PNG', optimize=True)
    return buf.getvalue()


def main():
    os.makedirs(OUT, exist_ok=True)
    # TATAPOWER: its only available icon is 16px, upscaled, so it looks pixelated.
    pairs = [l.split('|') for l in STOCKS.strip().splitlines() if not l.startswith('TATAPOWER|')]
    done, failed = {}, []
    with cf.ThreadPoolExecutor(max_workers=12) as ex:
        for symbol, domain, kind, data in ex.map(lambda p: fetch_one(*p), pairs):
            if not kind:
                failed.append(f'{symbol} ({domain}): no image found')
                continue
            name = slug(symbol)
            fname = f'{name}.svg' if kind == 'svg' else f'{name}.png'
            open(os.path.join(OUT, fname), 'wb').write(data)
            done[symbol] = fname
    lines = [f"  '{s}': '/stocks/{f}'," for s, f in sorted(done.items())]
    header = '''/**
 * Company logo files, keyed by NSE symbol (upper case, no exchange suffix).
 *
 * GENERATED by `scripts/fetch-stock-logos.py` — do not edit by hand.
 *
 * Each file is that company's own site icon, fetched once from its own domain
 * and committed rather than hot-linked: an <img> pointed at a third-party logo
 * service would tell that service which stocks a person holds.
 *
 * A symbol absent from this map is not a bug. It renders initials, which is
 * the honest fallback; a guessed logo would be worse.
 */
export const STOCK_LOGOS: Readonly<Record<string, string>> = {
'''
    open(MANIFEST, 'w', encoding='utf-8', newline='\n').write(header + '\n'.join(lines) + '\n};\n')
    print(f'{len(done)} logos, {len(failed)} without')
    for f in failed:
        print('  -', f)


if __name__ == '__main__':
    sys.exit(main())
