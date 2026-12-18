package main

import (
	"sort"
	"strings"
	"time"
)

// BurstGroup 连拍组：一组在时间上连续拍摄、拍摄参数相近的照片
type BurstGroup struct {
	ID      string   `json:"id"`
	Name    string   `json:"name"`
	Paths   []string `json:"paths"`
	Count   int      `json:"count"`
	StartAt string   `json:"startAt"`
}

// GetBurstGroups 根据 EXIF 拍摄时间把照片归为连拍组。
// 判定规则：按拍摄时间排序，相邻两张相差不超过 gapSeconds 秒、且相机型号一致时归为同一组。
// 只有 2 张及以上才作为连拍组返回；读不到拍摄时间的照片单列（不参与连拍）。
func (a *App) GetBurstGroups(paths []string, gapSeconds int) ([]BurstGroup, error) {
	if gapSeconds <= 0 {
		gapSeconds = 2
	}
	type shot struct {
		path   string
		t      time.Time
		camera string
	}
	var shots []shot
	for _, p := range paths {
		info := readPhotoInfo(p)
		t, ok := parseExifTime(info.DateTime)
		if !ok {
			continue
		}
		shots = append(shots, shot{path: p, t: t, camera: strings.ToLower(strings.TrimSpace(info.Camera))})
	}
	sort.SliceStable(shots, func(i, j int) bool {
		if shots[i].t.Equal(shots[j].t) {
			return shots[i].path < shots[j].path
		}
		return shots[i].t.Before(shots[j].t)
	})

	groups := make([]BurstGroup, 0)
	var cur *BurstGroup
	var curCamera string
	var curLast time.Time
	flush := func() {
		if cur != nil && len(cur.Paths) >= 2 {
			cur.Count = len(cur.Paths)
			groups = append(groups, *cur)
		}
		cur = nil
	}
	for _, s := range shots {
		if cur == nil {
			cur = &BurstGroup{Paths: []string{s.path}, StartAt: formatShotTime(s.t)}
			curCamera = s.camera
			curLast = s.t
			continue
		}
		gap := s.t.Sub(curLast).Seconds()
		if gap <= float64(gapSeconds) && gap >= 0 && s.camera == curCamera {
			cur.Paths = append(cur.Paths, s.path)
			curLast = s.t
		} else {
			flush()
			cur = &BurstGroup{Paths: []string{s.path}, StartAt: formatShotTime(s.t)}
			curCamera = s.camera
			curLast = s.t
		}
	}
	flush()
	for i := range groups {
		groups[i].ID = "burst-" + itoa(i+1)
		groups[i].Name = "连拍 " + groups[i].StartAt + " · " + itoa(groups[i].Count) + " 张"
	}
	return groups, nil
}

func parseExifTime(s string) (time.Time, bool) {
	s = strings.TrimSpace(s)
	if s == "" {
		return time.Time{}, false
	}
	layouts := []string{
		"2006:01:02 15:04:05",
		"2006:01:02 15:04:05.999",
		"2006-01-02 15:04:05",
	}
	for _, l := range layouts {
		if t, err := time.ParseInLocation(l, s, time.Local); err == nil {
			return t, true
		}
	}
	return time.Time{}, false
}

func formatShotTime(t time.Time) string {
	return t.Format("01-02 15:04:05")
}

func itoa(n int) string {
	if n == 0 {
		return "0"
	}
	neg := n < 0
	if neg {
		n = -n
	}
	buf := make([]byte, 0, 20)
	for n > 0 {
		buf = append([]byte{byte('0' + n%10)}, buf...)
		n /= 10
	}
	if neg {
		buf = append([]byte{'-'}, buf...)
	}
	return string(buf)
}
