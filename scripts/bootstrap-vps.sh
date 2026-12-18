#!/bin/bash
# bootstrap-vps.sh — Ubuntu VPS 第一次設定。
# 用法：scp 到 VPS 後 sudo bash bootstrap-vps.sh
#
# ⚠️ 互動防呆：每個關鍵步驟後會要求按 y 才繼續，金鑰登入未驗證前不會關 password auth。

set -euo pipefail

require_y() {
  read -r -p "$1 [y/N] " ans
  if [[ "$ans" != "y" && "$ans" != "Y" ]]; then
    echo "中止"; exit 1
  fi
}

echo "=== Step 1: 系統更新 ==="
apt update && apt upgrade -y

echo "=== Step 2: 安裝基礎工具 ==="
apt install -y ufw fail2ban unattended-upgrades curl
dpkg-reconfigure -plow unattended-upgrades || true

echo "=== Step 3: 建立 deploy 使用者 ==="
if ! id deploy &>/dev/null; then
  adduser --disabled-password --gecos "" deploy
fi
mkdir -p /home/deploy/.ssh
echo "請手動把本機 SSH 公鑰貼進 /home/deploy/.ssh/authorized_keys"
echo "格式：ssh-ed25519 AAAA... your_email"
read -r -p "完成後按 Enter 繼續..." _
chown -R deploy:deploy /home/deploy/.ssh
chmod 700 /home/deploy/.ssh
chmod 600 /home/deploy/.ssh/authorized_keys 2>/dev/null || {
  echo "❌ /home/deploy/.ssh/authorized_keys 不存在，中止"; exit 1;
}

echo ""
echo "👉 開新終端跑：ssh deploy@$(hostname -I | awk '{print $1}')"
echo "   驗證金鑰登入成功才繼續，否則會把自己鎖在門外！"
require_y "金鑰登入驗證成功？"

echo "=== Step 4: 關閉 root 直登 + 密碼登入 ==="
sed -i 's/^#*PermitRootLogin.*/PermitRootLogin no/' /etc/ssh/sshd_config
sed -i 's/^#*PasswordAuthentication.*/PasswordAuthentication no/' /etc/ssh/sshd_config
systemctl restart sshd
echo "✅ sshd 重啟完成"

echo "=== Step 5: 防火牆 ==="
ufw allow OpenSSH
ufw allow 80
ufw allow 443
ufw --force enable
ufw status verbose

echo "=== Step 6: 安裝 Docker ==="
if ! command -v docker &>/dev/null; then
  curl -fsSL https://get.docker.com | sh
fi
usermod -aG docker deploy

echo "=== Step 7: 建立 /opt/indocument ==="
mkdir -p /opt/indocument
chown deploy:deploy /opt/indocument

echo ""
echo "🎉 Bootstrap 完成！接下來："
echo "   1. su - deploy"
echo "   2. cd /opt/indocument"
echo "   3. git clone <your-repo> ."
echo "   4. cp .env.example .env && vim .env  （填入 production 值）"
echo "   5. docker compose up -d"
