package main

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"sort"
	"strings"

	wailsruntime "github.com/wailsapp/wails/v2/pkg/runtime"
)

// Project 表示一个 PA 项目
type Project struct {
	Name string `json:"name"`
	Path string `json:"path"`
}

func projectsFile() string {
	base, err := os.UserConfigDir()
	if err != nil {
		base, _ = os.UserHomeDir()
	}
	return filepath.Join(base, "PhotographyAssistant", "projects.json")
}

func readProjects() ([]Project, error) {
	f := projectsFile()
	data, err := os.ReadFile(f)
	if err != nil {
		if os.IsNotExist(err) {
			return []Project{}, nil
		}
		return nil, err
	}
	var projects []Project
	if err := json.Unmarshal(data, &projects); err != nil {
		return nil, err
	}
	if projects == nil {
		projects = []Project{}
	}
	return projects, nil
}

func writeProjects(projects []Project) error {
	f := projectsFile()
	if err := os.MkdirAll(filepath.Dir(f), 0755); err != nil {
		return err
	}
	data, err := json.MarshalIndent(projects, "", "  ")
	if err != nil {
		return err
	}
	return os.WriteFile(f, data, 0644)
}

// ListProjects 返回 PA 项目列表
func (a *App) ListProjects() ([]Project, error) {
	projects, err := readProjects()
	if err != nil {
		return nil, err
	}
	sort.Slice(projects, func(i, j int) bool { return projects[i].Name < projects[j].Name })
	return projects, nil
}

// SelectProjectLocation 打开目录对话框，选择项目位置
func (a *App) SelectProjectLocation() (string, error) {
	return wailsruntime.OpenDirectoryDialog(a.ctx, wailsruntime.OpenDialogOptions{Title: "选择项目位置"})
}

// CreateProject 在 parentDir 下创建以 name 命名的文件夹，并加入 PA 项目列表
func (a *App) CreateProject(parentDir string, name string) ([]Project, error) {
	name = strings.TrimSpace(name)
	if name == "" {
		return nil, fmt.Errorf("项目名称不能为空")
	}
	if strings.ContainsAny(name, `\/:*?"<>|`) {
		return nil, fmt.Errorf("项目名称包含非法字符")
	}
	if parentDir == "" {
		return nil, fmt.Errorf("请先选择项目位置")
	}

	full := filepath.Join(parentDir, name)
	if err := os.MkdirAll(full, 0755); err != nil {
		return nil, fmt.Errorf("无法创建项目文件夹: %w", err)
	}

	projects, err := readProjects()
	if err != nil {
		return nil, err
	}
	for _, p := range projects {
		if strings.EqualFold(p.Path, full) {
			return nil, fmt.Errorf("该项目已存在")
		}
	}
	projects = append(projects, Project{Name: name, Path: full})
	if err := writeProjects(projects); err != nil {
		return nil, err
	}
	return projects, nil
}

// RemoveProject 删除项目。mode: "disk" = 磁盘中删除（含文件夹内容）; "pa" = 仅从 PA 列表移除
func (a *App) RemoveProject(path string, mode string) ([]Project, error) {
	projects, err := readProjects()
	if err != nil {
		return nil, err
	}
	kept := make([]Project, 0, len(projects))
	found := false
	for _, p := range projects {
		if p.Path == path {
			found = true
			continue
		}
		kept = append(kept, p)
	}
	if !found {
		return nil, fmt.Errorf("项目不在 PA 列表中")
	}

	if mode == "disk" {
		if err := os.RemoveAll(path); err != nil {
			return nil, fmt.Errorf("删除磁盘文件夹失败: %w", err)
		}
	}
	if err := writeProjects(kept); err != nil {
		return nil, err
	}
	return kept, nil
}
