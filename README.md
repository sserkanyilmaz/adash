# adash

Kişisel, sınırsız bir pano. Apple Freeform hissinde tek bir tuval: fotoğraf bırak, sağa-sola-yukarı-aşağı kaydır, yakınlaş; canlı veri widget'larını, medyayı ve plan araçlarını yan yana koy. Hem sen tarayıcıdan, hem AI agent'lar CLI ya da HTTP API ile ekler, taşır, günceller, siler. Her widget bir veritabanı satırı; tarayıcı değişiklikleri canlı (SSE) gösterir.

13 widget tipi:

| grup | tipler |
|---|---|
| Veri | `log` (tarihli kâr/zarar satırları), `stat` (tek büyük sayı), `chart` (çizgi/çubuk), `table`, `custom` (sandbox iframe içinde serbest HTML) |
| Medya | `image` (fotoğraf), `embed` (YouTube / Spotify), `web` (mini tarayıcı), `link` (önizlemeli bağlantı) |
| Plan | `note` (markdown not), `todo` (işaretlenebilir liste), `sticky` (renkli kâğıt not), `frame` (widget'ları gruplayan alan) |

Koordinatlar dünya pikseli: `x`, `y` negatif olabilir, sınır yok; `z` üst üste binme sırası (büyük = önde).

## Tuvalde kullanım

- **Kaydır:** boş alanı sürükle, iki parmakla kaydır ya da tekerlek; her yerden Space + sürükle.
- **Yakınlaş:** pinch, ⌘/Ctrl + tekerlek, sağ alttaki − % + düğmeleri, "Tümünü sığdır", ⌘0 / ⌘+ / ⌘−.
- **Ekle:** sağ üstteki "+" ya da boş alana çift tık; fotoğraf dosyası sürükle-bırak; yapıştır (fotoğraf, YouTube/Spotify linki, başka link ya da düz metin → yapışkan not).
- **Düzenle:** tıkla = seç. Başlıktan sürükle (sticky, foto, çerçeve: her yerinden), köşeden boyutlandır, Shift ile çoklu seçim, Delete ile sil ("Geri al" 5 sn), oklarla 1 px (Shift: 10 px) kaydır. Alt basılıyken 8 px ızgaraya yapışmaz.

## Çalıştırma

Gerekenler: Node 22+, pnpm 10.

```sh
pnpm install
pnpm build          # web arayüzünü web/dist'e derler
pnpm start          # API + arayüz: http://localhost:4321
```

Geliştirme: `pnpm dev:server` ve ayrı terminalde `pnpm dev:web` (Vite; `/api` ve `/uploads` sunucuya yönlenir).

Docker:

```sh
docker compose up -d --build   # http://localhost:4321; veri adash-data volume'unda: /data/adash.db + /data/uploads/
```

v1 (12 kolonlu ızgara) veritabanı ilk açılışta kendiliğinden piksele çevrilir (`PRAGMA user_version` 0 → 1, tek transaction, satır kaybı yok). Yine de önce `adash.db` dosyasını yedekle.

Ortam değişkenleri:

| değişken | varsayılan | ne |
|---|---|---|
| `PORT` | `4321` | sunucu portu |
| `HOST` | tüm arayüzler | dinlenen adres. Sadece bu makine için `HOST=127.0.0.1`. Docker'da boş bırak. |
| `ADASH_DB` | `./data/adash.db` | SQLite dosyası. Yüklenen fotoğraflar yanındaki `uploads/` klasörüne gider. |
| `ADASH_TOKEN` | yok | Ayarlıysa GET dışı her `/api` isteği ve `/api/preview` `Authorization: Bearer <token>` ister. Tarayıcıda bir kez `http://localhost:4321/?token=<token>` aç. Sunucu LAN'a ya da Docker ile açıksa token ayarla. |
| `ADASH_URL` | `http://localhost:4321` | CLI'ın bağlandığı adres |

Güvenlik notları: JSON yazma istekleri `Content-Type: application/json` ister (başka sitelerin tarayıcıdan yazmasını engeller). Yüklemeler yalnızca PNG/JPEG/WebP/GIF/AVIF, en çok 15 MB, içerik baytlarıyla doğrulanır; SVG/HTML reddedilir. `/api/preview` yalnızca http(s) çeker ve sayfanın kendisini hiç döndürmez; ama yerel ağdaki adresleri de çekebilir, bu yüzden token açıkken token ister.

## CLI örnekleri

`cli/adash.mjs` bağımlılıksız; `node cli/adash.mjs ...` ya da `pnpm link --global` sonrası `adash ...`.

```sh
adash new log "Günlük Kârlar" --id karlar
adash add karlar "LP" -150 --date "12 Kasım"
adash add karlar "BTC 50x" 3500 --date "13 Kasım"   # pano: toplam +3.350 $

adash img ./tatil.jpg --caption "Kaş"                 # yükler + fotoğraf widget'ı
adash embed "https://youtu.be/dQw4w9WgXcQ"
adash sticky "Süt al" --color pink
adash new todo "Yapılacaklar" --id yap
adash todo yap "Faturayı öde"                         # satır ekler; id: adash get yap
adash done yap <itemId>
adash frame "Hafta planı" --x -600 --y -400
adash move yap --x -560 --y -340 --z 10

adash ls                                              # tip, id, x,y, w×h, z + boş alan önerisi
adash api GET /api/schema                             # ham API
```

Tüm komutlar: `adash --help`, tek komut: `adash <komut> --help`.

## Agent kullanımı

Agent'lar için kurallar ve örnekler: [cli/README.md](cli/README.md). Kısaca: önce `adash ls --json` / `adash schema --json` ile bak, var olan widget'ı tekrar kullan, boş alana yerleştir. Sözleşme: [docs/SPEC.md](docs/SPEC.md) + [docs/SPEC-v2.md](docs/SPEC-v2.md) (çakışırsa v2 geçerli), tipler: `shared/types.ts`.

## Kontroller

```sh
pnpm typecheck && pnpm test && node --test cli/ && pnpm build
pnpm e2e            # gerçek sunucu (port 4341) + gerçek CLI: v1 senaryosu, yükleme, önizleme, todo, taşıma, z, v1→v2 göç
```
