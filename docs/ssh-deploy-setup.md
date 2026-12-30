# Panduan Setup SSH Key untuk CI/CD GitHub Actions (cPanel)

Dokumen ini menjelaskan langkah lengkap menyiapkan autentikasi **SSH Key** agar GitHub Actions (`.github/workflows/deploy.yml`) dapat men-deploy Cybank ke shared hosting cPanel secara otomatis tanpa menyimpan password cPanel (`SSH_PASSWORD` / `sshpass`).

---

## Mengapa SSH Key?

- **Lebih aman:** Password akun cPanel tidak perlu disimpan di GitHub Secrets.
- **Tidak ikut putus saat ganti password:** Jika password cPanel diubah, proses CI/CD tetap berjalan normal.
- **Mudah dicabut/rotasi:** Cukup hapus atau *Deauthorize* key di cPanel tanpa memengaruhi akses lain.
- **Build CI lebih cepat:** Tidak perlu menginstal `sshpass` setiap kali workflow berjalan.

---

## Prasyarat

1. Akses **cPanel** hosting dengan fitur **SSH Access** aktif.
2. Akses admin ke repository GitHub (**Settings → Secrets and variables → Actions**).
3. `ssh-keygen` (sudah tersedia bawaan di Windows 10/11 PowerShell, macOS, dan Linux).

---

## Langkah 1: Generate SSH Key Pair

Buat pasangan key baru khusus untuk deploy Cybank. Gunakan tipe `ed25519` dan **kosongkan passphrase** (tekan Enter dua kali) karena key ini akan dipakai secara non-interaktif oleh GitHub Actions.

### Windows (PowerShell)
```powershell
ssh-keygen -t ed25519 -C "github-actions-cybank" -f "$env:USERPROFILE\.ssh\cybank_deploy"
```

### Linux / macOS
```bash
ssh-keygen -t ed25519 -C "github-actions-cybank" -f ~/.ssh/cybank_deploy
```

Perintah di atas menghasilkan 2 file:

| File | Jenis | Kegunaan |
| :--- | :--- | :--- |
| `cybank_deploy.pub` | **Public Key** | Dipasang di cPanel (*SSH Access*) |
| `cybank_deploy` | **Private Key** | Disimpan di GitHub Secret (`SSH_PRIVATE_KEY`) — **rahasia, jangan pernah di-commit ke Git** |

### Menyalin isi key ke clipboard

**Windows (PowerShell):**
```powershell
# Copy Public Key (untuk cPanel)
Get-Content "$env:USERPROFILE\.ssh\cybank_deploy.pub" | Set-Clipboard

# Copy Private Key (untuk GitHub Secret)
Get-Content "$env:USERPROFILE\.ssh\cybank_deploy" -Raw | Set-Clipboard
```

**macOS:**
```bash
pbcopy < ~/.ssh/cybank_deploy.pub   # Public Key
pbcopy < ~/.ssh/cybank_deploy       # Private Key
```

**Linux (xclip):**
```bash
xclip -selection clipboard < ~/.ssh/cybank_deploy.pub
xclip -selection clipboard < ~/.ssh/cybank_deploy
```

---

## Langkah 2: Import & Authorize Public Key di cPanel

1. Login ke **cPanel** hosting.
2. Buka menu **Security → SSH Access**, lalu klik **Manage SSH Keys**.
3. Klik **Import Key**:
   - **Choose a name for this key:** `github-cybank` (atau nama deskriptif lainnya).
   - **Paste the private key:** biarkan **kosong**.
   - **Passphrase:** biarkan **kosong**.
   - **Paste the public key:** paste seluruh isi file `cybank_deploy.pub` (satu baris, diawali `ssh-ed25519 ...`).
   - Klik **Import**.
4. **Wajib — Authorize Key:**
   - Kembali ke halaman **Manage SSH Keys** → bagian **Public Keys**.
   - Cari key `github-cybank` (status awalnya *not authorized*).
   - Klik **Manage** → klik tombol **Authorize**.
   - Pastikan status berubah menjadi **authorized**.

> **Catatan:** Langkah **Authorize** menambahkan public key ke `~/.ssh/authorized_keys` di server. Jika langkah ini dilewati, koneksi SSH akan selalu gagal dengan `Permission denied (publickey)`.

---

## Langkah 3: Uji Koneksi SSH dari Lokal (Opsional tapi Disarankan)

Sebelum menaruh key di GitHub, uji langsung dari terminal lokal untuk memastikan cPanel menerima key tersebut:

### Windows (PowerShell)
```powershell
ssh -i "$env:USERPROFILE\.ssh\cybank_deploy" -o IdentitiesOnly=yes -p 2223 sibn9212@jembayan.iixcp.rumahweb.net "echo OK && pwd"
```

### Linux / macOS
```bash
ssh -i ~/.ssh/cybank_deploy -o IdentitiesOnly=yes -p 2223 sibn9212@jembayan.iixcp.rumahweb.net "echo OK && pwd"
```

Jika berhasil tanpa diminta password dan mencetak `OK` beserta path home directory server, berarti key sudah aktif dengan benar.

---

## Langkah 4: Simpan Private Key di GitHub Secrets

1. Buka repository GitHub → **Settings**.
2. Di sidebar kiri, pilih **Secrets and variables → Actions**.
3. Klik **New repository secret**:
   - **Name:** `SSH_PRIVATE_KEY`
   - **Secret:** paste seluruh isi file `cybank_deploy`, termasuk baris pembuka dan penutup:
     ```text
     -----BEGIN OPENSSH PRIVATE KEY-----
     ...
     -----END OPENSSH PRIVATE KEY-----
     ```
4. Klik **Add secret**.
5. *(Opsional)* Jika sebelumnya memakai `SSH_PASSWORD`, secret lama tersebut bisa dihapus setelah deploy dengan SSH key terbukti berhasil.

---

## Langkah 5: Cara Kerja Workflow Deploy

Di [`.github/workflows/deploy.yml`](../.github/workflows/deploy.yml), langkah deploy menjalankan:

```yaml
- name: Deploy to shared hosting via SSH
  env:
    SSH_PRIVATE_KEY: ${{ secrets.SSH_PRIVATE_KEY }}
  run: |
    mkdir -p ~/.ssh
    chmod 700 ~/.ssh
    printf '%s\n' "$SSH_PRIVATE_KEY" | tr -d '\r' > ~/.ssh/deploy_key
    chmod 600 ~/.ssh/deploy_key
    trap 'rm -f ~/.ssh/deploy_key' EXIT

    tar -czf - -C out . | ssh \
      -i ~/.ssh/deploy_key \
      -o IdentitiesOnly=yes \
      -o BatchMode=yes \
      -p 2223 \
      -o StrictHostKeyChecking=no \
      -o UserKnownHostsFile=/dev/null \
      sibn9212@jembayan.iixcp.rumahweb.net \
      '
        target="public_html/cybank"
        mkdir -p "$target"
        tar -xzf - -C "$target"

        find "$target" -type d -exec chmod 755 {} + 2>/dev/null || true
        find "$target" -type f -exec chmod 644 {} + 2>/dev/null || true
      '
```

Penjelasan opsi penting yang dipakai:
- `tr -d '\r'` — membersihkan karakter CRLF (`\r\n`) jika private key disalin dari Windows, agar OpenSSH di runner Linux tidak gagal membaca key.
- `chmod 600 ~/.ssh/deploy_key` — wajib agar OpenSSH tidak menolak private key karena permission terlalu longgar.
- `trap 'rm -f ~/.ssh/deploy_key' EXIT` — memastikan file private key selalu dihapus saat step selesai (baik sukses maupun gagal).
- `-o IdentitiesOnly=yes` — memaksa SSH hanya memakai key `deploy_key` tanpa mencoba key lain.
- `-o BatchMode=yes` — mencegah SSH menggantung menunggu input password jika autentikasi key gagal.

---

## Troubleshooting

| Gejala / Error | Kemungkinan Penyebab | Solusi |
| :--- | :--- | :--- |
| `Permission denied (publickey).` | Public key di cPanel belum di-**Authorize**, atau public/private key tidak berpasangan. | Buka cPanel → *SSH Access → Manage SSH Keys* → klik **Manage** → **Authorize**. Pastikan `SSH_PRIVATE_KEY` adalah pasangan dari `.pub` yang di-import. |
| `Load key ...: error in libcrypto` | Isi `SSH_PRIVATE_KEY` terpotong, kurang baris `BEGIN`/`END`, atau key punya passphrase. | Pastikan seluruh isi file private key disalin utuh dan buat ulang key tanpa passphrase. |
| `Connection refused` / `Connection timed out` | Port SSH berbeda, layanan SSH tidak aktif, atau IP runner terblokir firewall hosting. | Cek port SSH yang benar di cPanel/hosting (`2223` untuk Rumahweb) dan pastikan akses SSH aktif. |
| `tar: Child returned status 141` | Koneksi SSH terputus sebelum stream `tar` selesai (biasanya akibat error autentikasi di atasnya). | Lihat baris error SSH tepat di atas pesan `tar` untuk penyebab utamanya. |

---

## Rotasi / Pencabutan Key

Jika private key diduga bocor atau ingin diganti berkala:
1. Buka cPanel → **SSH Access → Manage SSH Keys** → **Manage** pada key lama → **Deauthorize**, lalu **Delete**.
2. Ulangi **Langkah 1–4** dengan key pair baru dan perbarui secret `SSH_PRIVATE_KEY` di GitHub.
