# Travelologist POS 安装包 0.5.1

| 电脑 | 下载 |
|---|---|
| Windows 10 / 11（64 位） | `Travelologist-POS-0.5.1-windows-setup.exe` |
| Mac，M1 / M2 / M3 / M4 芯片 | `Travelologist-POS-0.5.1-mac-arm64.zip` |
| Mac，Intel 芯片 | `Travelologist-POS-0.5.1-mac-x64.zip` |
| 网页管理端（放到网站 /pos-admin/） | `pos-admin.zip`，上线方法见 main 分支的 `docs/网页管理端-上线.md` |
| 云端（CloudBase 云函数） | `pos-api.zip`，部署方法见 main 分支的 `docs/cloudbase-部署.md` |

## Windows 安装

双击 `Travelologist-POS-0.5.1-windows-setup.exe`。如果出现「Windows 已保护你的电脑」，点「更多信息」→「仍要运行」，然后按提示安装。安装不需要管理员权限，完成后桌面和开始菜单里会有 Travelologist POS。

## 首次使用

1. 先按 `docs/cloudbase-部署.md` 部署云函数，拿到云端地址。
2. 打开程序，填入云端地址。
3. 身份选「综合管理」，工号 `0001`，PIN `0000`，登录后按提示修改 PIN。
