package main

import (
	"os/exec"
)

// openInExplorer opens a folder in Windows Explorer
func openInExplorer(path string) error {
	cmd := exec.Command("explorer.exe", path)
	return cmd.Start()
}
