package main

import (
	"bytes"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"image"
	"image/jpeg"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"time"
)

// ---------- AI 对话：DeepSeek 代理 ----------
// 后端调用 DeepSeek Chat Completions（兼容 OpenAI 的 tool_calls），
// 把模型发起的工具调用解析为前端动作（勾选/导入/切盘符等），返回给前端执行。

const deepSeekEndpoint = "https://api.deepseek.com/chat/completions"
const deepSeekModel = "deepseek-flash" // DeepSeek-V4.1-Flash，原生多模态视觉理解

// AIMessage 对话消息（前端维护历史，全量传入实现上下文记忆）
// Images 为可选的 base64 data URL 列表，随该条消息一起发给模型识别
type AIMessage struct {
	Role    string   `json:"role"`
	Content string   `json:"content"`
	Images  []string `json:"images,omitempty"`
}

// AIFile 当前浏览目录中的文件（供 AI 了解可选照片）
type AIFile struct {
	Name  string `json:"name"`
	Path  string `json:"path"`
	Ext   string `json:"ext"`
	IsDir bool   `json:"isDir"`
}

// AIContext 当前程序状态上下文
type AIContext struct {
	Stage      int       `json:"stage"` // 当前阶段：0拷卡 1筛选 2重命名 3修图 4导出
	Drive      string    `json:"drive"`
	BrowsePath string    `json:"browsePath"`
	Files      []AIFile  `json:"files"`
	Selected   []string  `json:"selected"`
	Imported   []string  `json:"imported"`
	RawFormat  string    `json:"rawFormat"`
	Workspace  string    `json:"workspace"`
	GroupBy    string    `json:"groupBy"`          // 当前分组方式：none/name/date/type/size/custom
	Groups     []AIGroup `json:"groups,omitempty"` // 当前自定义分组（AI 定义的情况下）
}

// AIGroup 一个自定义分组：组名 + 该组包含的照片完整路径
type AIGroup struct {
	Name  string   `json:"name"`
	Paths []string `json:"paths"`
}

// AIAction 前端要执行的动作
type AIAction struct {
	Type    string       `json:"type"` // selectPhotos / selectAll / clearSelection / import / switchDrive / openFolder / setGroup / setGroups / renameFiles / autoRename
	Paths   []string     `json:"paths,omitempty"`
	Drive   string       `json:"drive,omitempty"`
	Path    string       `json:"path,omitempty"`
	GroupBy string       `json:"groupBy,omitempty"`
	Groups  []AIGroup    `json:"groups,omitempty"` // setGroups 时由 AI 自由定义的分组
	Pairs   []RenamePair `json:"pairs,omitempty"`  // renameFiles 时：path=原路径 newName=新文件名
	Digits  int          `json:"digits,omitempty"` // autoRename 时编号位数
	Note    string       `json:"note,omitempty"`
}

// AIChatResult AI 回复结果
type AIChatResult struct {
	Reply   string     `json:"reply"`
	Actions []AIAction `json:"actions"`
	Trail   []string   `json:"trail,omitempty"` // AI 自主遍历/识图的操作轨迹，展示给用户
}

// ---------- 请求/响应结构 ----------
type dsToolCall struct {
	ID       string `json:"id"`
	Type     string `json:"type"`
	Function struct {
		Name      string `json:"name"`
		Arguments string `json:"arguments"`
	} `json:"function"`
}

// dsContentPart 多模态消息内容片段（text / image_url）
type dsContentPart struct {
	Type     string `json:"type"`
	Text     string `json:"text,omitempty"`
	ImageURL *struct {
		URL string `json:"url"`
	} `json:"image_url,omitempty"`
}

type dsMessage struct {
	Role             string       `json:"role"`
	Content          interface{}  `json:"content,omitempty"` // string 或 []dsContentPart
	ReasoningContent string       `json:"reasoning_content,omitempty"`
	ToolCalls        []dsToolCall `json:"tool_calls,omitempty"`
	ToolCallID       string       `json:"tool_call_id,omitempty"`
}

type dsTool struct {
	Type     string `json:"type"`
	Function struct {
		Name        string                 `json:"name"`
		Description string                 `json:"description"`
		Parameters  map[string]interface{} `json:"parameters"`
	} `json:"function"`
}

type dsRequest struct {
	Model    string      `json:"model"`
	Messages []dsMessage `json:"messages"`
	Tools    []dsTool    `json:"tools,omitempty"`
	Stream   bool        `json:"stream"`
}

type dsResponse struct {
	Choices []struct {
		Message      dsMessage `json:"message"`
		FinishReason string    `json:"finish_reason"`
	} `json:"choices"`
	Error *struct {
		Message string `json:"message"`
	} `json:"error"`
}

func strSchema(desc string) map[string]interface{} {
	return map[string]interface{}{"type": "string", "description": desc}
}

// aiTools 定义暴露给 DeepSeek 的工具
func aiTools() []dsTool {
	tools := make([]dsTool, 0, 10)

	add := func(name, desc string, props map[string]interface{}, required []string) {
		var t dsTool
		t.Type = "function"
		t.Function.Name = name
		t.Function.Description = desc
		t.Function.Parameters = map[string]interface{}{
			"type":       "object",
			"properties": props,
		}
		if len(required) > 0 {
			t.Function.Parameters["required"] = required
		}
		tools = append(tools, t)
	}

	add("list_drives", "列出本机所有磁盘盘符（含相机储存卡）。当你需要找照片但还不知道在哪个盘时先调用它。无需参数。",
		map[string]interface{}{}, nil)

	add("list_directory", "列出任意文件夹里的内容（子文件夹和文件，含完整路径与大小）。你可以用它逐层遍历：先列盘符根目录，再进入子文件夹，直到找到目标照片。参数 path 为要列出的文件夹完整路径；留空表示当前浏览目录。",
		map[string]interface{}{"path": strSchema("要列出的文件夹完整路径，如 E:\\ 或 E:\\DCIM\\100EOSR7；留空表示当前目录")}, nil)

	add("read_images", "真正查看一张或多张图片画面内容（场景、主体、颜色、构图等）。当你需要判断照片是否符合用户的描述时调用它——传入图片完整路径，系统会把图片真实画面送给你看。最多 20 张。参数 paths 为图片完整路径数组。注意：只能看 JPG/JPEG/PNG/GIF/BMP/WEBP/TIFF，RAW（CR3/NEF/ARW 等）无法解码，请改看其同名 JPG。",
		map[string]interface{}{"paths": map[string]interface{}{
			"type": "array", "description": "要查看的图片完整路径数组",
			"items": strSchema("图片完整路径"),
		}}, []string{"paths"})

	add("read_burst_groups", "在筛选阶段使用：自动检测当前照片中的连拍组（拍摄时间相近、相机相同的连续照片）。返回每组的组名与组内照片路径。你可以据此判断哪些是连拍序列，再用 apply_groups 把连拍组体现在界面分组里，或用 select_photos 选中某组。参数 paths 可选，留空表示当前目录所有照片；gapSeconds 为连拍时间间隔秒数，默认 2 秒。",
		map[string]interface{}{
			"paths":      map[string]interface{}{"type": "array", "description": "要检测的照片完整路径数组，留空用当前目录", "items": strSchema("文件完整路径")},
			"gapSeconds": map[string]interface{}{"type": "integer", "description": "连拍时间间隔秒数，默认 2"},
		}, nil)

	add("read_metadata", "读取一张或多张照片的 EXIF 拍摄参数（ISO、快门速度、光圈、相机型号、镜头、焦距、拍摄时间、曝光补偿）。当用户询问 ISO 或按拍摄参数分类时必须用这个工具，不要靠画面猜测。参数 paths 为图片完整路径数组，最多 20 张。注意：RAW 可能读不到 EXIF，此时优先读其同名 JPG。",
		map[string]interface{}{"paths": map[string]interface{}{
			"type":        "array",
			"description": "要读取拍摄参数的图片完整路径数组",
			"items":       strSchema("图片完整路径"),
		}}, []string{"paths"})

	add("select_photos", "勾选（选中）指定照片文件，使它们在界面点选框中显示为已选中。参数 paths 可以是你通过 list_directory 发现的任意文件路径（不限于当前目录，也不限于当前文件列表）。",
		map[string]interface{}{"paths": map[string]interface{}{
			"type": "array", "description": "要勾选的照片完整路径数组",
			"items": strSchema("文件完整路径"),
		}}, []string{"paths"})

	add("select_all", "勾选当前目录中的所有照片文件（不含文件夹）。", map[string]interface{}{}, nil)

	add("clear_selection", "取消当前所有已勾选的照片。", map[string]interface{}{}, nil)

	add("apply_groups", "设置文件列表的自定义分组，由你自己决定分几组、每组叫什么名字、哪些照片属于哪一组。界面会立即按你给的分组显示。参数 groups 是分组数组，每项含 name（组名，任意文字，如「ISO 800」「有鸟」「夜景」）和 paths（该组的照片完整路径数组）。传空数组表示取消分组。分组依据完全由你判断：可以先 list_directory 拿文件、read_metadata 读拍摄参数、read_images 看画面，再自己决定怎么分。不属于任何一组的照片会显示在「其他」组里。",
		map[string]interface{}{"groups": map[string]interface{}{
			"type":        "array",
			"description": "分组数组；空数组表示取消分组",
			"items": map[string]interface{}{
				"type": "object",
				"properties": map[string]interface{}{
					"name":  strSchema("组名，可任意命名"),
					"paths": map[string]interface{}{"type": "array", "description": "该组包含的照片完整路径", "items": strSchema("文件完整路径")},
				},
				"required": []string{"name", "paths"},
			},
		}}, []string{"groups"})

	add("import_selected", "把当前已勾选的照片拷到工作区的「拷卡」文件夹。执行前通常需要先用 select_photos 或 select_all 勾选照片。",
		map[string]interface{}{}, nil)

	add("switch_drive", "切换到指定盘符浏览（进入该盘根目录）。参数 drive 形如 E: 或 E:\\。",
		map[string]interface{}{"drive": strSchema("盘符，如 E:")}, []string{"drive"})

	add("open_folder", "进入当前目录中的指定文件夹。path 必须是当前文件列表中的文件夹完整路径。",
		map[string]interface{}{"path": strSchema("文件夹完整路径")}, []string{"path"})

	add("rename_files", "重命名阶段使用：按你指定的新名字重命名一个或多个文件。参数 pairs 是数组，每项 path=文件完整路径、newName=新文件名（不含路径；可含扩展名，省略则沿用原扩展名）。同名 RAW 与 JPG 想保持同编号时，给它们传相同的 newName（都不带扩展名即可）。执行前可用 list_directory 确认文件真实路径。",
		map[string]interface{}{"pairs": map[string]interface{}{
			"type": "array", "description": "重命名项数组",
			"items": map[string]interface{}{
				"type": "object",
				"properties": map[string]interface{}{
					"path":    strSchema("文件完整路径"),
					"newName": strSchema("新文件名，如 0001 或 sunset.JPG"),
				},
				"required": []string{"path", "newName"},
			},
		}}, []string{"pairs"})

	add("auto_rename", "重命名阶段使用：把指定文件夹里所有照片按 EXIF 拍摄时间从早到晚排序，用从 1 开始的连续自然数重命名，同名 RAW 与 JPG 自动分配相同编号、扩展名各自保留。参数 path 为文件夹完整路径（留空用当前重命名目录），digits 为编号位数（如 4 表示 0001、0002，留空默认 4）。",
		map[string]interface{}{
			"path":   strSchema("要重命名的文件夹完整路径，留空用当前重命名目录"),
			"digits": map[string]interface{}{"type": "integer", "description": "编号位数，默认 4"},
		}, nil)

	return tools
}

// buildSystemPrompt 把当前程序状态写成系统提示，让 AI 知道可操作的对象
func buildSystemPrompt(ctx AIContext) string {
	var b strings.Builder
	b.WriteString("你是「摄影师照片导航器」桌面程序的 AI 助手，拥有操作电脑文件系统的完全权限。你能主动遍历文件夹、查看图片内容、勾选照片、拷卡。不要只会给文字建议——要用工具真正把事情做完。\n")
	b.WriteString("规则：\n")
	b.WriteString("1. 需要找照片时，自己动手：用 list_drives 找盘符，用 list_directory 逐层进入文件夹遍历，直到找到目标文件。不要假设文件一定在当前目录。\n")
	b.WriteString("2. 若需要根据画面内容判断（例如「有鸟的照片」「日落那几张」），用 read_images 查看图片真实画面，再据此挑选。不要凭文件名猜测画面。涉及 ISO、快门、光圈、机型等拍摄参数时，必须用 read_metadata 读取 EXIF，绝对不要靠画面或噪点猜测；读不到就如实说未知。\n")
	b.WriteString("3. 找到后调用 select_photos 勾选；paths 用 list_directory 返回的完整路径即可，不限于当前文件列表。\n")
	b.WriteString("4. 拷卡前需要用户已明确要求拷卡；先勾选再调用 import_selected。\n")
	b.WriteString("5. 已拷卡的照片不要重复勾选拷卡。\n")
	b.WriteString("6. 你可以在同一轮里连续调用多个工具（例如先 list_directory 再 read_images 再 select_photos），系统会依次真实执行。\n")
	b.WriteString("7. 用户要求「分组显示」「分几组」「按某种依据分组」时，用 apply_groups 自己定义分组：由你决定分几组、每组叫什么名字、哪些照片属于哪一组。界面没有任何预设分组规则——不要问用户「程序支持哪几种分组」，按你的判断直接分。需要依据时先用 list_directory / read_metadata / read_images 取信息，再一次性把分组结果传给 apply_groups。不属于任何一组的照片会自动归入「其他」。\n")
	b.WriteString("8. 筛选阶段：当前目录通常是工作区的「拷卡」文件夹。用户让你协助筛选时，可用 read_metadata 读拍摄参数、read_images 看画面、read_burst_groups 检测连拍组，然后用 apply_groups 把分组（如连拍组、 rejects/精选）体现在界面，用 select_photos 勾选要保留或要剔除的照片。界面顶部「筛选」按钮会把已勾选照片复制到工作区「筛选」文件夹。\n")
	b.WriteString("9. 重命名阶段（当前阶段为 2）：当前目录是工作区的「筛选」文件夹，文件列表里每条都是真实文件路径（同名 RAW 与 JPG 是两个独立文件）。用户让你重命名时：若要按拍摄时间统一连续编号，用 auto_rename（它会自动读 EXIF 时间、同名 RAW/JPG 同编号、位数可选）；若要按你的命名方案逐项改名，先用 read_metadata 读拍摄时间或 read_images 看内容，再调用 rename_files 传 pairs，同名 RAW 与 JPG 传相同 newName（不带扩展名即可保持各自扩展名）。\n")
	b.WriteString("10. 操作完成后用简短中文说明你遍历了哪里、看了哪些照片、勾选/拷卡/重命名了几张。\n\n")
	b.WriteString("【当前程序状态】\n")
	stageNames := []string{"0 拷卡", "1 分类筛选", "2 重命名", "3 修图调色", "4 导出发布"}
	stageName := "未知"
	if ctx.Stage >= 0 && ctx.Stage < len(stageNames) {
		stageName = stageNames[ctx.Stage]
	}
	b.WriteString("当前阶段：" + stageName + "\n")
	b.WriteString("当前盘符：" + ctx.Drive + "\n")
	b.WriteString("当前目录：" + ctx.BrowsePath + "\n")
	b.WriteString("工作区：" + ctx.Workspace + "\n")
	b.WriteString("RAW格式设置：" + ctx.RawFormat + "\n")
	b.WriteString("当前分组方式：" + ctx.GroupBy + "\n")
	if len(ctx.Groups) > 0 {
		var gs []string
		for _, g := range ctx.Groups {
			gs = append(gs, fmt.Sprintf("%s(%d 张)", g.Name, len(g.Paths)))
		}
		b.WriteString("当前自定义分组：" + strings.Join(gs, "、") + "\n")
	}
	importedSet := make(map[string]bool)
	for _, n := range ctx.Imported {
		importedSet[strings.ToLower(n)] = true
	}
	b.WriteString("已导入文件名：" + strings.Join(ctx.Imported, ", ") + "\n")
	b.WriteString("当前已勾选路径：" + strings.Join(ctx.Selected, ", ") + "\n")
	b.WriteString("当前文件列表：\n")
	for _, f := range ctx.Files {
		flag := "文件"
		if f.IsDir {
			flag = "文件夹"
		}
		mark := ""
		if !f.IsDir && importedSet[strings.ToLower(f.Name)] {
			mark = " [已导入]"
		}
		b.WriteString(fmt.Sprintf("- %s | %s | %s%s\n", f.Name, f.Path, flag, mark))
	}
	return b.String()
}

// matchPath 把 AI 传来的路径（可能是文件名或完整路径）匹配为已知文件池中的完整路径
func matchPath(p string, files []AIFile, wantDir bool) string {
	p = strings.TrimSpace(p)
	if p == "" {
		return ""
	}
	norm := func(s string) string {
		return strings.ToLower(strings.ReplaceAll(s, "/", "\\"))
	}
	for _, f := range files {
		if f.IsDir != wantDir {
			continue
		}
		if norm(f.Path) == norm(p) || norm(f.Name) == norm(p) || norm(filepath.Base(f.Path)) == norm(filepath.Base(p)) {
			return f.Path
		}
	}
	// 文件池中找不到时，若本身是磁盘上真实存在的文件/目录也接受（AI 可能直接给出 list_directory 发现的完整路径）
	if info, err := os.Stat(p); err == nil && info.IsDir() == wantDir {
		return p
	}
	return ""
}

// execTool 把工具调用转成前端动作，并给出工具结果文本（供 DeepSeek 继续推理）
func execTool(name string, args map[string]interface{}, ctx AIContext) (AIAction, string) {
	switch name {
	case "select_photos":
		raw, _ := args["paths"].([]interface{})
		paths := make([]string, 0, len(raw))
		for _, v := range raw {
			s, _ := v.(string)
			if m := matchPath(s, ctx.Files, false); m != "" {
				paths = append(paths, m)
			}
		}
		if len(paths) == 0 {
			return AIAction{}, "没有匹配到有效照片路径，请检查当前文件列表。"
		}
		return AIAction{Type: "selectPhotos", Paths: paths, Note: fmt.Sprintf("已勾选 %d 张照片", len(paths))},
			fmt.Sprintf("已勾选 %d 张照片：%s", len(paths), strings.Join(paths, ", "))

	case "select_all":
		return AIAction{Type: "selectAll", Note: "已全选当前目录照片"}, "已勾选当前目录所有照片。"

	case "clear_selection":
		return AIAction{Type: "clearSelection", Note: "已取消全部勾选"}, "已取消所有勾选。"

	case "apply_groups":
		raw, _ := args["groups"].([]interface{})
		groups := make([]AIGroup, 0, len(raw))
		assigned := 0
		for _, item := range raw {
			obj, _ := item.(map[string]interface{})
			if obj == nil {
				continue
			}
			name, _ := obj["name"].(string)
			name = strings.TrimSpace(name)
			if name == "" {
				name = "未命名分组"
			}
			rawPaths, _ := obj["paths"].([]interface{})
			paths := make([]string, 0, len(rawPaths))
			for _, v := range rawPaths {
				s, _ := v.(string)
				p := strings.TrimSpace(s)
				if p == "" {
					continue
				}
				if m := matchPath(p, ctx.Files, false); m != "" {
					p = m
				}
				paths = append(paths, p)
			}
			if len(paths) == 0 {
				continue
			}
			assigned += len(paths)
			groups = append(groups, AIGroup{Name: name, Paths: paths})
		}
		if len(groups) == 0 {
			return AIAction{Type: "setGroups", Groups: []AIGroup{}, Note: "已取消分组"}, "已取消分组（未收到有效分组内容）。"
		}
		var names []string
		for _, g := range groups {
			names = append(names, fmt.Sprintf("%s(%d)", g.Name, len(g.Paths)))
		}
		return AIAction{Type: "setGroups", Groups: groups, Note: "已分组：" + strings.Join(names, "、")},
			fmt.Sprintf("已按你的定义分成 %d 组，共 %d 张照片：%s。未列出的照片会自动归入「其他」。", len(groups), assigned, strings.Join(names, "、"))

	case "import_selected":
		if len(ctx.Selected) == 0 {
			return AIAction{}, "当前没有已勾选的照片，无法拷卡。请先用 select_photos 勾选。"
		}
		return AIAction{Type: "import", Note: "已执行拷卡"}, "已提交拷卡命令，正在把勾选的照片拷到工作区。"

	case "switch_drive":
		drive, _ := args["drive"].(string)
		if drive == "" {
			return AIAction{}, "缺少 drive 参数。"
		}
		drive = strings.TrimSpace(drive)
		drive = strings.TrimRight(drive, "\\/: ")
		drive = strings.ToUpper(drive)
		if len(drive) != 1 || drive[0] < 'A' || drive[0] > 'Z' {
			return AIAction{}, "盘符无效。"
		}
		return AIAction{Type: "switchDrive", Drive: drive, Note: "切换盘符 " + drive}, "正在切换到盘符 " + drive + "。"

	case "open_folder":
		path, _ := args["path"].(string)
		m := matchPath(path, ctx.Files, true)
		if m == "" {
			return AIAction{}, "没有匹配到有效文件夹路径。"
		}
		return AIAction{Type: "openFolder", Path: m, Note: "进入文件夹 " + filepath.Base(m)}, "正在进入文件夹 " + m + "。"

	case "rename_files":
		raw, _ := args["pairs"].([]interface{})
		pairs := make([]RenamePair, 0, len(raw))
		for _, item := range raw {
			obj, _ := item.(map[string]interface{})
			if obj == nil {
				continue
			}
			p, _ := obj["path"].(string)
			nn, _ := obj["newName"].(string)
			p = strings.TrimSpace(p)
			nn = strings.TrimSpace(nn)
			if p == "" || nn == "" {
				continue
			}
			// 用 matchPath 把文件名/路径匹配为真实存在的文件
			mp := matchPath(p, ctx.Files, false)
			if mp == "" {
				mp = p
			}
			pairs = append(pairs, RenamePair{Path: mp, NewName: nn})
		}
		if len(pairs) == 0 {
			return AIAction{}, "没有有效的重命名项，请检查 pairs 参数。"
		}
		names := make([]string, 0, len(pairs))
		for _, p := range pairs {
			names = append(names, p.NewName)
		}
		return AIAction{Type: "renameFiles", Pairs: pairs, Note: fmt.Sprintf("重命名 %d 个文件", len(pairs))},
			fmt.Sprintf("已提交重命名 %d 个文件：%s", len(pairs), strings.Join(names, ", "))

	case "auto_rename":
		path, _ := args["path"].(string)
		path = strings.TrimSpace(path)
		if path == "" {
			path = ctx.BrowsePath
		}
		digits := 4
		if d, ok := args["digits"].(float64); ok && d >= 1 && d <= 9 {
			digits = int(d)
		}
		return AIAction{Type: "autoRename", Path: path, Digits: digits, Note: "按拍摄时间自动重命名"},
			fmt.Sprintf("已提交自动重命名：目录 %s，编号 %d 位（同名 RAW/JPG 同编号）", path, digits)

	default:
		return AIAction{}, "未知工具：" + name
	}
}

func blankToUnknown(s string) string {
	if strings.TrimSpace(s) == "" {
		return "未知"
	}
	return s
}

// imageToDataURL 读取本地图片、缩放后转 base64 data URL（stdlib only，供 AI 看图）
func imageToDataURL(path string, maxSize int) (string, error) {
	if maxSize <= 0 {
		maxSize = 1024
	}
	data, err := os.ReadFile(path)
	if err != nil {
		return "", fmt.Errorf("无法读取图片: %w", err)
	}
	img, _, err := image.Decode(bytes.NewReader(data))
	if err != nil {
		return "", fmt.Errorf("无法解码图片（可能是不支持的 RAW/HEIC 格式）: %w", err)
	}
	b := img.Bounds()
	w, h := b.Dx(), b.Dy()
	if w > maxSize || h > maxSize {
		var nw, nh int
		if w > h {
			nw, nh = maxSize, h*maxSize/w
		} else {
			nw, nh = w*maxSize/h, maxSize
		}
		img = resizeImage(img, nw, nh)
	}
	var buf bytes.Buffer
	if err := jpeg.Encode(&buf, img, &jpeg.Options{Quality: 80}); err != nil {
		return "", err
	}
	return "data:image/jpeg;base64," + base64.StdEncoding.EncodeToString(buf.Bytes()), nil
}

// autoToolResult 自主工具执行结果：文本结果 + 可选的多模态图片片段 + 展示轨迹 + 新发现的文件
type autoToolResult struct {
	Text      string
	ImageURLs []string // 已转 data URL 的图片，作为多模态内容喂给模型看
	Trail     string   // 给用户看的操作轨迹简述
	Files     []AIFile // 遍历中发现的文件，登记进 AI 可见文件池
}

// execAutoTool 执行完全在后端进行的自主工具（列盘/列目录/看图）。
// 返回 (result, handled)；handled=false 表示不是自主工具，交给 execTool 处理成前端动作。
func execAutoTool(name string, args map[string]interface{}, ctx AIContext) (autoToolResult, bool) {
	var r autoToolResult
	switch name {
	case "list_drives":
		drives := make([]string, 0)
		for _, letter := range "ABCDEFGHIJKLMNOPQRSTUVWXYZ" {
			root := string(letter) + ":\\"
			if _, err := os.Stat(root); err == nil {
				drives = append(drives, string(letter)+":")
			}
		}
		r.Text = "本机磁盘盘符：" + strings.Join(drives, "、") + "。当前浏览盘符：" + ctx.Drive + "。"
		r.Trail = "列出磁盘盘符：" + strings.Join(drives, " ")
		return r, true

	case "list_directory":
		path, _ := args["path"].(string)
		path = strings.TrimSpace(path)
		if path == "" {
			path = ctx.BrowsePath
		}
		path = strings.TrimRight(path, "\\/:")
		if len(path) == 2 && path[1] == ':' {
			path += "\\"
		}
		entries, err := os.ReadDir(path)
		if err != nil {
			r.Text = "无法读取目录 " + path + "：" + err.Error()
			r.Trail = "读取目录失败：" + path
			return r, true
		}
		var b strings.Builder
		b.WriteString("目录 " + path + " 的内容：\n")
		dirCount, fileCount := 0, 0
		for _, e := range entries {
			name := e.Name()
			if strings.HasPrefix(name, ".") {
				continue
			}
			full := filepath.Join(path, name)
			info, err := e.Info()
			if err != nil {
				continue
			}
			if e.IsDir() {
				b.WriteString(fmt.Sprintf("- [文件夹] %s | %s\n", name, full))
				dirCount++
			} else {
				ext := strings.ToLower(filepath.Ext(name))
				b.WriteString(fmt.Sprintf("- [文件] %s | %s | %s | %d 字节\n", name, full, ext, info.Size()))
				fileCount++
			}
			r.Files = append(r.Files, AIFile{Name: name, Path: full, Ext: strings.ToLower(filepath.Ext(name)), IsDir: e.IsDir()})
		}
		b.WriteString(fmt.Sprintf("（共 %d 个文件夹，%d 个文件）\n", dirCount, fileCount))
		r.Text = b.String()
		r.Trail = fmt.Sprintf("遍历 %s（%d 文件夹 / %d 文件）", path, dirCount, fileCount)
		return r, true

	case "read_metadata":
		raw, _ := args["paths"].([]interface{})
		if len(raw) > 20 {
			raw = raw[:20]
		}
		var b strings.Builder
		seen := map[string]bool{}
		read := 0
		for _, v := range raw {
			p, _ := v.(string)
			p = strings.TrimSpace(p)
			if p == "" {
				continue
			}
			if m := matchPath(p, ctx.Files, false); m != "" {
				p = m
			}
			if seen[p] {
				continue
			}
			seen[p] = true
			info := readPhotoInfo(p)
			iso := "未知"
			if info.ISO > 0 {
				iso = fmt.Sprintf("%d", info.ISO)
			}
			b.WriteString(fmt.Sprintf("- %s | ISO: %s | 快门: %s | 光圈: %s | 相机: %s | 镜头: %s | 焦距: %s | 拍摄时间: %s | 曝光补偿: %s",
				info.Name, iso, blankToUnknown(info.Shutter), blankToUnknown(info.Aperture),
				blankToUnknown(info.Camera), blankToUnknown(info.Lens), blankToUnknown(info.FocalLength),
				blankToUnknown(info.DateTime), blankToUnknown(info.ExposureBias)))
			if info.Error != "" {
				b.WriteString(" | 读取失败: " + info.Error)
			}
			b.WriteString("\n")
			read++
		}
		if read == 0 {
			r.Text = "没有匹配到有效图片路径，请先用 list_directory 找到完整路径。"
			r.Trail = "读取拍摄参数失败"
			return r, true
		}
		r.Text = b.String()
		r.Trail = fmt.Sprintf("读取拍摄参数：%d 张图片", read)
		return r, true

	case "read_burst_groups":
		raw, _ := args["paths"].([]interface{})
		paths := make([]string, 0, len(raw))
		for _, v := range raw {
			if s, _ := v.(string); strings.TrimSpace(s) != "" {
				paths = append(paths, strings.TrimSpace(s))
			}
		}
		if len(paths) == 0 {
			for _, f := range ctx.Files {
				if !f.IsDir {
					paths = append(paths, f.Path)
				}
			}
		}
		gap := 2
		if g, ok := args["gapSeconds"].(float64); ok && g > 0 {
			gap = int(g)
		}
		groups, err := (&App{}).GetBurstGroups(paths, gap)
		if err != nil || len(groups) == 0 {
			r.Text = "没有检测到连拍组（相邻拍摄间隔不超过 " + itoa(gap) + " 秒且相机相同的照片组）。"
			r.Trail = "检测连拍组：未发现"
			return r, true
		}
		var b strings.Builder
		b.WriteString(fmt.Sprintf("检测到 %d 个连拍组：\n", len(groups)))
		for _, g := range groups {
			b.WriteString(fmt.Sprintf("- %s | %s\n", g.Name, strings.Join(g.Paths, ", ")))
		}
		r.Text = b.String()
		r.Trail = fmt.Sprintf("检测连拍组：%d 组", len(groups))
		return r, true

	case "read_images":
		raw, _ := args["paths"].([]interface{})
		if len(raw) > 20 {
			raw = raw[:20]
		}
		images := make([]string, 0, len(raw))
		seen := map[string]bool{}
		viewed := make([]string, 0, len(raw))
		for _, v := range raw {
			p, _ := v.(string)
			p = strings.TrimSpace(p)
			if p == "" {
				continue
			}
			key := strings.ToLower(strings.ReplaceAll(p, "/", "\\"))
			if seen[key] {
				continue
			}
			dataURL, err := imageToDataURL(p, 1024)
			if err != nil {
				continue
			}
			seen[key] = true
			images = append(images, dataURL)
			viewed = append(viewed, filepath.Base(p))
		}
		if len(images) == 0 {
			r.Text = "这些图片都无法解码查看。可能是不支持的格式（如 RAW/HEIC），或路径不存在。请改用同名的 JPG/JPEG 文件再试。"
			r.Trail = "看图失败（无可读图片）"
			return r, true
		}
		r.ImageURLs = images
		r.Text = "以下是你要求查看的 " + fmt.Sprintf("%d", len(images)) + " 张图片的真实画面：" + strings.Join(viewed, "、") + "。请根据画面内容回答用户。"
		r.Trail = "查看图片画面：" + strings.Join(viewed, "、")
		return r, true
	}
	return r, false
}

// callDeepSeek 执行一次 Chat Completions 请求
func callDeepSeek(key string, messages []dsMessage, tools []dsTool) (dsMessage, error) {
	body, err := json.Marshal(dsRequest{Model: deepSeekModel, Messages: messages, Tools: tools, Stream: false})
	if err != nil {
		return dsMessage{}, err
	}
	req, err := http.NewRequest("POST", deepSeekEndpoint, bytes.NewReader(body))
	if err != nil {
		return dsMessage{}, err
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Authorization", "Bearer "+key)
	client := &http.Client{Timeout: 120 * time.Second}
	resp, err := client.Do(req)
	if err != nil {
		return dsMessage{}, err
	}
	defer resp.Body.Close()
	data, err := io.ReadAll(resp.Body)
	if err != nil {
		return dsMessage{}, err
	}
	var out dsResponse
	if err := json.Unmarshal(data, &out); err != nil {
		return dsMessage{}, fmt.Errorf("解析响应失败: %w", err)
	}
	if out.Error != nil && out.Error.Message != "" {
		return dsMessage{}, fmt.Errorf("DeepSeek: %s", out.Error.Message)
	}
	if resp.StatusCode != 200 {
		return dsMessage{}, fmt.Errorf("DeepSeek HTTP %d: %s", resp.StatusCode, string(data))
	}
	if len(out.Choices) == 0 {
		return dsMessage{}, fmt.Errorf("DeepSeek 返回空结果")
	}
	return out.Choices[0].Message, nil
}

// AIChat 主入口：对话 + 工具编排
func (a *App) AIChat(messages []AIMessage, ctx AIContext) (AIChatResult, error) {
	result := AIChatResult{Actions: make([]AIAction, 0), Trail: make([]string, 0)}

	paths, err := readAppPaths()
	if err != nil {
		return result, err
	}
	key := strings.TrimSpace(paths.DeepSeekKey)
	if key == "" {
		return result, fmt.Errorf("尚未设置 DeepSeek API Key，请在设置中填写")
	}

	// 构造 messages：system（含当前状态）+ 对话历史
	msgs := []dsMessage{{Role: "system", Content: buildSystemPrompt(ctx)}}
	for _, m := range messages {
		if m.Role != "user" && m.Role != "assistant" {
			continue
		}
		var content interface{} = m.Content
		// user 消息若附图，构造 text + image_url 多模态内容
		if m.Role == "user" && len(m.Images) > 0 {
			parts := []dsContentPart{{Type: "text", Text: m.Content}}
			for _, dataURL := range m.Images {
				if dataURL == "" {
					continue
				}
				iu := &struct {
					URL string `json:"url"`
				}{URL: dataURL}
				parts = append(parts, dsContentPart{Type: "image_url", ImageURL: iu})
			}
			content = parts
		}
		msgs = append(msgs, dsMessage{Role: m.Role, Content: content})
	}

	tools := aiTools()
	// 多轮工具调用：AI 可连续自主遍历目录、看图、勾选、导入。最多 24 轮防止死循环。
	for round := 0; round < 24; round++ {
		msg, err := callDeepSeek(key, msgs, tools)
		if err != nil {
			return result, err
		}
		if len(msg.ToolCalls) == 0 {
			if s, ok := msg.Content.(string); ok {
				result.Reply = s
			}
			return result, nil
		}

		// 把 assistant 的 tool_calls 消息原样加入历史
		msgs = append(msgs, dsMessage{Role: "assistant", Content: msg.Content, ReasoningContent: msg.ReasoningContent, ToolCalls: msg.ToolCalls})

		// 逐个执行工具，生成前端动作 + 工具结果消息
		for _, call := range msg.ToolCalls {
			var args map[string]interface{}
			if err := json.Unmarshal([]byte(call.Function.Arguments), &args); err != nil {
				args = map[string]interface{}{}
			}

			// 优先尝试后端自主工具（列盘/列目录/看图）
			if auto, handled := execAutoTool(call.Function.Name, args, ctx); handled {
				if auto.Trail != "" {
					result.Trail = append(result.Trail, auto.Trail)
				}
				// 遍历发现的文件登记进文件池，供后续 select_photos 匹配
				if len(auto.Files) > 0 {
					known := make(map[string]bool)
					for _, f := range ctx.Files {
						known[strings.ToLower(strings.ReplaceAll(f.Path, "/", "\\"))] = true
					}
					for _, f := range auto.Files {
						k := strings.ToLower(strings.ReplaceAll(f.Path, "/", "\\"))
						if !known[k] {
							ctx.Files = append(ctx.Files, f)
							known[k] = true
						}
					}
				}
				// 看图：把图片作为多模态内容放回，让模型真正"看到"画面
				if len(auto.ImageURLs) > 0 {
					parts := []dsContentPart{{Type: "text", Text: auto.Text}}
					for _, dataURL := range auto.ImageURLs {
						iu := &struct {
							URL string `json:"url"`
						}{URL: dataURL}
						parts = append(parts, dsContentPart{Type: "image_url", ImageURL: iu})
					}
					msgs = append(msgs, dsMessage{Role: "tool", ToolCallID: call.ID, Content: parts})
				} else {
					msgs = append(msgs, dsMessage{Role: "tool", ToolCallID: call.ID, Content: auto.Text})
				}
				continue
			}

			// 其余为前端动作工具
			action, toolResult := execTool(call.Function.Name, args, ctx)
			if action.Type != "" {
				result.Actions = append(result.Actions, action)
				if action.Note != "" {
					result.Trail = append(result.Trail, action.Note)
				}
				// select/clear 会改变 ctx.Selected，供后续 import 工具判断
				switch action.Type {
				case "selectPhotos":
					ctx.Selected = append(ctx.Selected, action.Paths...)
				case "selectAll":
					for _, f := range ctx.Files {
						if !f.IsDir {
							ctx.Selected = append(ctx.Selected, f.Path)
						}
					}
				case "clearSelection":
					ctx.Selected = nil
				}
			}
			msgs = append(msgs, dsMessage{Role: "tool", ToolCallID: call.ID, Content: toolResult})
		}
	}

	result.Reply = "（已达到最大工具调用轮次，操作可能未完成。）"
	return result, nil
}
