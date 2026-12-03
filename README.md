# Zoom Recording Save

粘贴 Zoom 云录像链接，在弹出的 Chrome 窗口完成登录，工具会识别播放器实际请求的 MP4，将录像保存到本机的下载文件夹。

## 一行启动

先安装 [Node.js 22 或更新版本](https://nodejs.org/) 和 [桌面版 Google Chrome](https://www.google.com/chrome/)。在终端运行下面的命令，看到提示后粘贴录像链接并回车。

```sh
npx --yes --package=https://codeload.github.com/yyluck-luck/zoom-recording-save/tar.gz/v0.2.1 zoom-recording-save
```

支持 Zoom 的 `/rec/share/` 和 `/rec/play/` 链接。学校或公司账号请在浏览器里完成 SSO、双重验证或录像密码验证。工具使用临时浏览器会话。下载成功后，终端会显示文件路径。

开始播放后，工具会在内存中复用这条录像请求的 headers/cookies，仅向对应 Zoom 媒体地址下载。页面无需显示下载按钮。支持当前播放器直接请求的 MP4，HLS、DRM 和尚未获得播放权限的录像暂不支持。

文件分段下载，每段核对 Content-Range 和实际字节数，失败的段自动重试。完成后核对文件头并保存，同名文件自动编号。默认保存到 ~/Downloads，可在命令末尾追加 --output 指定目录。首次运行需要在新浏览器会话中登录，账号验证信息不会导出到文件。

仅保存你有权访问录像。下载期间请保留浏览器窗口。登录过期或网络持续失败时重新运行，当前版本在同一次运行中重试失败分段，跨进程重启会重新下载。

登录后如果出现“启动 / 下载 Zoom App”或账号主页，新版会尝试自动返回原录像链接，无需安装 Zoom App。如果仍停留在其他页面，在运行脚本的终端按一次回车，即可在同一个浏览器会话中重新打开录像。学校登录和双重验证仍需在浏览器内完成。

## Development

With desktop Chrome installed, run `npm ci`, then `npm test`. Eleven regression tests cover URL restrictions, incomplete transfers, incorrect Content-Range, chunk retry and reconstruction, filename collisions, browser sign-in redirects, a playback page with no download button, post-login app/profile landing recovery, protection of unfinished SSO forms, and explicit return requests. Browser tests use synthetic sessions and in-memory fixtures; they do not exercise a live institution's SSO. Run `node cli.js` to try a real recording in a fresh Chrome session.

The v0.2.0 transfer module was also checked against one authorized live Zoom recording: 43,550,067 bytes downloaded, matching the SHA-256 of an independently downloaded copy that passed full audio/video decoding. This verifies the real media transfer; the complete fresh-login CLI flow was tested with the synthetic browser fixture above.
