# adash-voice (host servisi)

adash.example mikrofonu: tarayıcı → adash `POST /api/voice` → bu servis (faster-whisper, CPU) → bot kutusundaki Bot botunun webhook'u → bot `adash` ile panoya koyar.

| Parça | Yer |
|---|---|
| Servis | `/opt/adash-voice/adash_voice.py`, `adash-voice.service`, dinler `172.17.0.1:4323` (docker köprüsü) |
| Ayar | `/etc/adash-voice.env` (`VOICE_KEY`, `VOICE_MODEL`, `VOICE_HOOK_FILE`), 0640 root:home |
| Bot webhook adresi | `/etc/adash-voice.hook` (gizli; kutuda `/home/bot/.adash-voice-hook`'tan kopyalanır) |
| Kutuya yol | LXD proxy device `hooks`: host `127.0.0.1:18800` → kutu `127.0.0.1:8800` |
| adash tarafı | deploy env: `ADASH_VOICE_URL=http://host.docker.internal:4323/voice`, `ADASH_VOICE_KEY`, `ADASH_HTTPS_URL` |
| https (mikrofon şartı) | `tailscale serve --https 8446` → `127.0.0.1:4321` |

Model: `large-v3-turbo`, GPU (`VOICE_DEVICE=cuda`, float16, ~2,4 GB VRAM), komut başına 0,4-0,7 sn; GPU açılmazsa servis CPU int8'e düşer (10-16 sn). Ölçüm 2026-11-16, 3 sn'lik ses: CPU'da `small` 3 sn ama Türkçe'de yetersiz (kullanıcı reddetti), `medium` 12 sn, `large-v3-turbo` 16 sn; GPU'da turbo karışık TR/EN cümleyi hatasız yazdı, `large-v3` 'Panoya'yı 'Fano'ya' yazdı. GPU için another GPU job (vLLM) durduruldu (2026-11-16, kullanıcı isteği). Değiştirmek: `/etc/adash-voice.env` içinde `VOICE_MODEL=`, sonra `sudo systemctl restart adash-voice`.

Güncelleme: `scp adash_voice.py server:/tmp/ && ssh server 'sudo install -m 644 /tmp/adash_voice.py /opt/adash-voice/ && sudo systemctl restart adash-voice'`.
Sağlık: `curl http://172.17.0.1:4323/health` → `{"ok":true,"model":…,"hook":true}`. Log: `journalctl -u adash-voice` (metin ve webhook adresi loglanmaz).

Webhook adresi: the bot adresi mail/webhook ile başlayan çalışmada bota vermez; kullanıcı bota sohbette "dash sesli komut adresini dosyaya yaz" der, bot kutuda `/home/bot/.adash-voice-hook` yazar. `adash-voice-hook-sync.timer` (dakikada bir, `/opt/adash-voice/hook-sync.sh`) dosyayı `/etc/adash-voice.hook`'a kopyalar; servis her istekte dosyayı okur, restart gerekmez.

## https://adash.example (mikrofon için)
Safari http sayfada mikrofonu açmaz. reverse proxy'e `adash.example` için self-signed sertifika (#56, CA değil, 2029-02-18'de biter) bağlı; `advanced_config` yalnız `GET /` isteğini https'e yönlendirir, http API (adash CLI, `ADASH_URL=http://adash.example`) aynen çalışır. Mac'te sertifika `~/.config/adash/dash-home-cert.pem`, login keychain'de SSL için güvenli (`security add-trusted-cert -r trustRoot -p ssl`). Başka cihaz: sertifikaya güven ekle ya da `https://adash.example.ts.net:8446` kullan. Geri alma: host #73 `certificate_id: 0`, `advanced_config: ""`; Mac'te `security remove-trusted-cert ~/.config/adash/dash-home-cert.pem`.

Bot ilerlemesi: `adash-gate` kutudan gelen her yazmaya `X-Adash-Actor: bot` ekler; sunucu bunu SSE `change` olayına `actor` olarak koyar, mikrofon hapı "Bot panoya koyuyor / Yapıldı" adımlarını bundan çıkarır (8 sn sessizlik = bitti).

Pano: adash isteğe `X-Adash-Board` / `X-Adash-Board-Name` (URL-encoded) başlıklarını ekler (tarayıcıda açık olan pano). Servis bunu webhook gövdesine `pano: {id, ad}` olarak ve `ne_yap` metnine "şu an X panosuna bakıyor, `--board X` kullan" diye koyar; bot hangi panoda çalışacağını buradan bilir.
