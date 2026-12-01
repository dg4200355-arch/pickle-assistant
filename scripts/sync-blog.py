#!/usr/bin/env python3
"""네이버 블로그 RSS -> blog.json 동기화 스크립트

- rss.blog.naver.com 은 Access-Control-Allow-Origin 헤더를 주지 않아 브라우저에서 직접 읽을 수 없다.
  그래서 이 스크립트가 RSS 를 읽어 저장소 안의 blog.json 을 갱신하고, 대시보드(app.js)는
  같은 출처의 blog.json 만 fetch 한다.
- 파이썬 표준 라이브러리만 사용한다. 인증이 필요한 것은 git push 뿐이고, 그건 이미 설정된
  gh/git 자격 증명을 그대로 쓴다.

사용 예 (저장소 루트 기준)
    python3 scripts/sync-blog.py                    # blog.json 만 갱신
    python3 scripts/sync-blog.py --push             # 갱신 후 변경이 있으면 커밋·푸시까지
    python3 scripts/sync-blog.py --check            # 갱신 결과를 쓰지 않고 상태만 확인

종료 코드
    0  정상 (갱신했거나 바뀐 내용이 없음)
    1  RSS 요청·파싱 실패 또는 git 실패 (blog.json 은 건드리지 않음)
"""

import argparse
import json
import os
import re
import subprocess
import sys
import urllib.error
import urllib.request
import xml.etree.ElementTree as ET
from datetime import datetime, timedelta, timezone
from email.utils import parsedate_to_datetime

BLOG_ID = "ofle14"
RSS_URL = "https://rss.blog.naver.com/{blog_id}.xml"
UA = "Mozilla/5.0 (compatible; pikuri-dashboard-blog-sync/1.0)"
KST = timezone(timedelta(hours=9))

# 카드에 넣을 최대 글 수 (페이지는 이 중 앞쪽 6개만 그린다)
MAX_POSTS = 12
# 쇼핑 커넥트(제품 추천) 글을 가려내는 제목 키워드
SHOP_WORDS = (
    "추천", "가성비", "리뷰", "소비전력", "최저가", "할인", "특가", "세일",
    "온풍기", "가습기", "공기청정기", "선풍기", "제습기", "에어프라이어", "전기요",
)
MODEL_RE = re.compile(r"[A-Z]{2,4}[- ]?\d{2,4}[A-Za-z0-9]*")

# 노출도(exposure)는 사람이 네이버 블로그탭·조회수로 직접 확인해 넣는 값이다.
# 스크립트는 이 값을 만들지 않고, 기존 blog.json 의 값을 그대로 옮겨 보존만 한다.
EXPOSURE_KEYS = ("level", "label", "note", "checked_at")
EXPOSURE_COMMENT = ("scripts/sync-blog.py 가 네이버 블로그 RSS 로 자동 생성합니다. "
                    "글별 노출도(exposure)는 사람이 직접 확인해 넣은 값이며 스크립트가 갱신해도 그대로 보존됩니다.")


def log(msg):
    print("[sync-blog] " + msg, flush=True)


def fetch(url):
    req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept": "text/xml,*/*"})
    with urllib.request.urlopen(req, timeout=20) as res:
        return res.read()


def text_of(item, tag):
    el = item.find(tag)
    if el is None or el.text is None:
        return ""
    return el.text.strip()


def clean_url(url):
    return url.split("?")[0].strip()


def badge_for(title, category):
    """배지: 제품 추천 글은 shop, 나머지는 news. 라벨은 사실만 담는다."""
    t = title or ""
    if any(w in t for w in SHOP_WORDS) or MODEL_RE.search(t):
        return "shop", "리빙·가전 추천"
    return "news", "트렌드·정보"


def build(blog_id=BLOG_ID):
    raw = fetch(RSS_URL.format(blog_id=blog_id))
    root = ET.fromstring(raw)
    channel = root.find("channel")
    if channel is None:
        raise ValueError("channel 없음")

    blog_title = text_of(channel, "title")
    posts = []
    for item in channel.findall("item"):
        title = text_of(item, "title")
        link = clean_url(text_of(item, "link"))
        if not title or not link:
            continue
        pub_raw = text_of(item, "pubDate")
        try:
            pub = parsedate_to_datetime(pub_raw).astimezone(KST)
        except Exception:
            continue
        category = text_of(item, "category")
        b_kind, b_label = badge_for(title, category)
        posts.append({
            "title": title,
            "url": link,
            "published": pub.isoformat(timespec="seconds"),
            "date": pub.strftime("%m.%d"),
            "time": pub.strftime("%H:%M"),
            "day": pub.strftime("%Y-%m-%d"),
            "category": category,
            "badge": b_kind,
            "badge_label": b_label,
            "exposure": None,  # 순위·노출 확인 전. 기존 값은 merge_exposure() 가 채운다.
        })

    if not posts:
        raise ValueError("글이 하나도 없음")

    posts.sort(key=lambda p: p["published"], reverse=True)
    now = datetime.now(KST)
    today = now.strftime("%Y-%m-%d")
    today_count = sum(1 for p in posts if p["day"] == today)

    return {
        "_comment": EXPOSURE_COMMENT,
        "source": RSS_URL.format(blog_id=blog_id),
        "blog_id": blog_id,
        "blog_title": blog_title,
        "generated_at": now.isoformat(timespec="seconds"),
        "generated_at_display": now.strftime("%m.%d %H:%M"),
        "today": today,
        "today_count": today_count,
        "total_in_feed": len(posts),
        "latest": {k: posts[0][k] for k in ("title", "url", "date", "time", "published")},
        "posts": posts[:MAX_POSTS],
    }


def post_key(url):
    return clean_url(url or "")


def clean_exposure(value):
    """저장된 exposure 값에서 쓸 수 있는 문자열 항목만 남긴다."""
    if not isinstance(value, dict):
        return None
    out = {}
    for k in EXPOSURE_KEYS:
        v = value.get(k)
        if isinstance(v, str) and v.strip():
            out[k] = v.strip()
    return out or None


def merge_exposure(data, old):
    """RSS 로 새로 만든 data 에 기존 blog.json 의 글별 노출도를 URL 로 맞춰 되살린다.

    - 같은 URL 의 글: level·label·note·checked_at 을 그대로 보존
    - 새로 올라온 글: exposure = None (대시보드에서 '측정 전'으로 표시)
    - 예전 파일에 없는 항목(exposure_checked_at 등)은 그대로 이어받는다
    """
    if not isinstance(old, dict):
        return data
    prev_posts = old.get("posts")
    if isinstance(prev_posts, list):
        prev = {}
        for p in prev_posts:
            if not isinstance(p, dict):
                continue
            key = post_key(p.get("url"))
            ex = clean_exposure(p.get("exposure"))
            if key and ex:
                prev[key] = ex
        for p in data["posts"]:
            p["exposure"] = prev.get(post_key(p["url"]))
    for k in ("exposure_checked_at", "exposure_scale"):
        if old.get(k) and not data.get(k):
            data[k] = old[k]
    return data


def load_existing(path):
    try:
        with open(path, encoding="utf-8") as f:
            return json.load(f)
    except Exception:
        return None


def same_content(old, new):
    if not old:
        return False
    a = {k: v for k, v in old.items() if k not in ("generated_at", "generated_at_display")}
    b = {k: v for k, v in new.items() if k not in ("generated_at", "generated_at_display")}
    return a == b


def git(repo, *args):
    res = subprocess.run(["git"] + list(args), cwd=repo, capture_output=True, text=True)
    if res.returncode != 0:
        raise RuntimeError("git %s 실패: %s" % (" ".join(args), (res.stderr or res.stdout).strip()))
    return res.stdout.strip()


def main():
    ap = argparse.ArgumentParser(description="네이버 블로그 RSS -> blog.json 동기화")
    ap.add_argument("--blog-id", default=BLOG_ID)
    ap.add_argument("--push", action="store_true", help="변경이 있으면 커밋하고 origin main 으로 푸시")
    ap.add_argument("--check", action="store_true", help="파일을 쓰지 않고 결과만 출력")
    ap.add_argument("--repo", default=os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
                    help="저장소 루트 (기본: 이 스크립트의 상위 폴더)")
    args = ap.parse_args()

    repo = os.path.abspath(args.repo)
    out_path = os.path.join(repo, "blog.json")

    try:
        data = build(args.blog_id)
    except (urllib.error.URLError, ET.ParseError, ValueError, OSError) as e:
        log("RSS 읽기 실패: %s" % e)
        return 1

    old = load_existing(out_path)
    merge_exposure(data, old)
    unchanged = same_content(old, data)
    log("최신 글 %s (%s) · 오늘 %d편 · 피드 %d편"
        % (data["latest"]["title"][:40], data["latest"]["date"] + " " + data["latest"]["time"],
           data["today_count"], data["total_in_feed"]))

    if args.check:
        log("변경 %s" % ("없음" if unchanged else "있음"))
        return 0

    if unchanged:
        # 내용이 그대로면 파일을 다시 쓰지 않는다 (불필요한 커밋 방지)
        if old.get("generated_at") != data["generated_at"]:
            data = old
        log("바뀐 내용 없음 - blog.json 그대로 둠")
        return 0

    with open(out_path, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, indent=2)
        f.write("\n")
    log("blog.json 갱신 (%d편)" % len(data["posts"]))

    if not args.push:
        return 0

    try:
        rel = "blog.json"
        git(repo, "add", rel)
        if not git(repo, "diff", "--cached", "--name-only"):
            log("스테이지된 변경 없음 - 푸시 생략")
            return 0
        latest = data["latest"]
        msg = "블로그 카드 자동 갱신: 최신 글 %s %s, %d편" % (
            latest["date"], latest["title"][:40], len(data["posts"]))
        git(repo, "commit", "-m", msg)
        git(repo, "push", "origin", "HEAD:main")
        log("커밋·푸시 완료: " + git(repo, "rev-parse", "--short", "HEAD"))
    except RuntimeError as e:
        log(str(e))
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
