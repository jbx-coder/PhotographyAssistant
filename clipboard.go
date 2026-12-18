package main

import "github.com/wailsapp/wails/v2/pkg/runtime"

// CopyToClipboard 将文本写入系统剪贴板，供前端「点击复制路径」使用。
func (a *App) CopyToClipboard(text string) error {
	return runtime.ClipboardSetText(a.ctx, text)
}

// OpenExternalURL 用系统默认浏览器打开外部链接。
func (a *App) OpenExternalURL(url string) {
	runtime.BrowserOpenURL(a.ctx, url)
}
