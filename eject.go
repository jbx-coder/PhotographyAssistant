package main

import (
	"fmt"
	"os/exec"
	"strings"
	"time"
)

// EjectDrive 弹出可移动磁盘（安全移除）
// 使用 Shell COM 的 InvokeVerb("Eject")，同步等待执行完成并重试，
// 避免异步启动多个进程互相竞争导致"点几次才弹掉"。
func (a *App) EjectDrive(drive string) error {
	drive = strings.TrimSpace(drive)
	if drive == "" {
		return fmt.Errorf("未指定盘符")
	}
	letter := strings.ToUpper(strings.TrimSuffix(strings.TrimSuffix(drive, "\\"), ":"))
	if len(letter) != 1 || letter[0] < 'A' || letter[0] > 'Z' {
		return fmt.Errorf("盘符无效: %s", drive)
	}
	root := letter + ":\\"

	// 先确认盘符存在
	if !driveExists(letter) {
		return fmt.Errorf("盘符 %s 不存在", letter)
	}

	// 同步执行 PowerShell 弹出，最多重试 3 次
	var lastErr error
	for attempt := 0; attempt < 3; attempt++ {
		if err := runEjectScript(root); err == nil {
			// 等待盘符真正消失（最多 3 秒）
			for i := 0; i < 15; i++ {
				time.Sleep(200 * time.Millisecond)
				if !driveExists(letter) {
					return nil
				}
			}
			// 命令成功但盘符仍在（可能被占用），继续重试
			lastErr = fmt.Errorf("储存卡仍被占用")
		} else {
			lastErr = err
		}
		time.Sleep(500 * time.Millisecond)
	}
	return fmt.Errorf("弹出失败: %w", lastErr)
}

// runEjectScript 同步执行弹出脚本，等待进程结束
func runEjectScript(root string) error {
	// 转义反斜杠供 PowerShell 字符串使用
	escaped := strings.ReplaceAll(root, `\`, `\\`)
	script := fmt.Sprintf(
		`$ErrorActionPreference='Stop';`+
			`$sh=New-Object -ComObject Shell.Application;`+
			`$item=$sh.Namespace(17).ParseName('%s');`+
			`if($item -eq $null){exit 1};`+
			`$item.InvokeVerb('Eject');`+
			`Start-Sleep -Milliseconds 300`,
		escaped,
	)
	cmd := exec.Command("powershell.exe", "-NoProfile", "-NonInteractive", "-WindowStyle", "Hidden", "-Command", script)
	return cmd.Run()
}

// driveExists 检查盘符是否存在
func driveExists(letter string) bool {
	cmd := exec.Command("cmd.exe", "/c", "if exist "+letter+":\\ exit 0")
	return cmd.Run() == nil
}
