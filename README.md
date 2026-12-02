# Zoom Recording Save

粘贴 Zoom 云录像链接，在弹出的 Chrome 窗口完成登录，工具会点击分享页上可用的下载按钮，将录像保存到本机的下载文件夹。

## 一行启动

先安装 [Node.js 22 或更新版本](https://nodejs.org/) 和 [桌面版 Google Chrome](https://www.google.com/chrome/)。在终端运行下面的命令，看到提示后粘贴录像链接并回车。

```sh
npx --yes --package=https://codeload.github.com/yyluck-luck/zoom-recording-save/tar.gz/v0.1.0 zoom-recording-save
```

支持 Zoom 的 `/rec/share/` 和 `/rec/play/` 链接。学校或公司账号请在浏览器里完成 SSO、双重验证或录像密码验证。工具使用临时浏览器会话。下载成功后，终端会显示文件路径。

如果页面有多个文件，或按钮语言未被识别，请在弹出的窗口手动选择 MP4 或 ZIP。每次调用保存一个文件。默认保存到 `~/Downloads`，同名文件自动编号。可在命令末尾追加 `--output "/path/to/folder"` 指定目录。程序最多等待十分钟让下载开始，已开始的传输可以继续。

如果只能在线播放，请让主持人在该录像的分享设置中打开 **Viewers can download**。下载过程中断时可以重新运行命令。程序等浏览器完成传输，并检查 MP4 或 ZIP 文件头后才写入最终文件。[Zoom 云录像分享说明](https://support.zoom.com/hc/en/article?id=zm_kb&sysparm_article=KB0067567)

## Development

With desktop Chrome installed, run `npm ci`, then `npm test`. The browser test uses a simulated sign-in redirect and an in-memory recording fixture. Run `node cli.js` to try a real recording in a fresh Chrome session.
