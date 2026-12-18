export namespace main {
	
	export class RenamePair {
	    path: string;
	    newName: string;
	
	    static createFrom(source: any = {}) {
	        return new RenamePair(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.path = source["path"];
	        this.newName = source["newName"];
	    }
	}
	export class AIGroup {
	    name: string;
	    paths: string[];
	
	    static createFrom(source: any = {}) {
	        return new AIGroup(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.name = source["name"];
	        this.paths = source["paths"];
	    }
	}
	export class AIAction {
	    type: string;
	    paths?: string[];
	    drive?: string;
	    path?: string;
	    groupBy?: string;
	    groups?: AIGroup[];
	    pairs?: RenamePair[];
	    digits?: number;
	    note?: string;
	
	    static createFrom(source: any = {}) {
	        return new AIAction(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.type = source["type"];
	        this.paths = source["paths"];
	        this.drive = source["drive"];
	        this.path = source["path"];
	        this.groupBy = source["groupBy"];
	        this.groups = this.convertValues(source["groups"], AIGroup);
	        this.pairs = this.convertValues(source["pairs"], RenamePair);
	        this.digits = source["digits"];
	        this.note = source["note"];
	    }
	
		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}
	export class AIChatResult {
	    reply: string;
	    actions: AIAction[];
	    trail?: string[];
	
	    static createFrom(source: any = {}) {
	        return new AIChatResult(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.reply = source["reply"];
	        this.actions = this.convertValues(source["actions"], AIAction);
	        this.trail = source["trail"];
	    }
	
		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}
	export class AIFile {
	    name: string;
	    path: string;
	    ext: string;
	    isDir: boolean;
	
	    static createFrom(source: any = {}) {
	        return new AIFile(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.name = source["name"];
	        this.path = source["path"];
	        this.ext = source["ext"];
	        this.isDir = source["isDir"];
	    }
	}
	export class AIContext {
	    stage: number;
	    drive: string;
	    browsePath: string;
	    files: AIFile[];
	    selected: string[];
	    imported: string[];
	    rawFormat: string;
	    workspace: string;
	    groupBy: string;
	    groups?: AIGroup[];
	
	    static createFrom(source: any = {}) {
	        return new AIContext(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.stage = source["stage"];
	        this.drive = source["drive"];
	        this.browsePath = source["browsePath"];
	        this.files = this.convertValues(source["files"], AIFile);
	        this.selected = source["selected"];
	        this.imported = source["imported"];
	        this.rawFormat = source["rawFormat"];
	        this.workspace = source["workspace"];
	        this.groupBy = source["groupBy"];
	        this.groups = this.convertValues(source["groups"], AIGroup);
	    }
	
		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}
	
	
	export class AIMessage {
	    role: string;
	    content: string;
	    images?: string[];
	
	    static createFrom(source: any = {}) {
	        return new AIMessage(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.role = source["role"];
	        this.content = source["content"];
	        this.images = source["images"];
	    }
	}
	export class CustomApp {
	    name: string;
	    path: string;
	
	    static createFrom(source: any = {}) {
	        return new CustomApp(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.name = source["name"];
	        this.path = source["path"];
	    }
	}
	export class AppPaths {
	    ps: string;
	    lr: string;
	    workspace: string;
	    rawFormat: string;
	    deepSeekKey: string;
	    customApps: CustomApp[];
	
	    static createFrom(source: any = {}) {
	        return new AppPaths(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.ps = source["ps"];
	        this.lr = source["lr"];
	        this.workspace = source["workspace"];
	        this.rawFormat = source["rawFormat"];
	        this.deepSeekKey = source["deepSeekKey"];
	        this.customApps = this.convertValues(source["customApps"], CustomApp);
	    }
	
		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}
	export class BrowseItem {
	    name: string;
	    path: string;
	    isDir: boolean;
	    size: number;
	    modTime: number;
	    ext: string;
	    thumbnail: string;
	
	    static createFrom(source: any = {}) {
	        return new BrowseItem(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.name = source["name"];
	        this.path = source["path"];
	        this.isDir = source["isDir"];
	        this.size = source["size"];
	        this.modTime = source["modTime"];
	        this.ext = source["ext"];
	        this.thumbnail = source["thumbnail"];
	    }
	}
	export class BurstGroup {
	    id: string;
	    name: string;
	    paths: string[];
	    count: number;
	    startAt: string;
	
	    static createFrom(source: any = {}) {
	        return new BurstGroup(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.id = source["id"];
	        this.name = source["name"];
	        this.paths = source["paths"];
	        this.count = source["count"];
	        this.startAt = source["startAt"];
	    }
	}
	
	export class DirEntry {
	    name: string;
	    path: string;
	    hasChild: boolean;
	
	    static createFrom(source: any = {}) {
	        return new DirEntry(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.name = source["name"];
	        this.path = source["path"];
	        this.hasChild = source["hasChild"];
	    }
	}
	export class FileInfo {
	    name: string;
	    path: string;
	    size: number;
	    modTime: string;
	    ext: string;
	    thumbnail: string;
	
	    static createFrom(source: any = {}) {
	        return new FileInfo(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.name = source["name"];
	        this.path = source["path"];
	        this.size = source["size"];
	        this.modTime = source["modTime"];
	        this.ext = source["ext"];
	        this.thumbnail = source["thumbnail"];
	    }
	}
	export class OperationResult {
	    success: number;
	    failed: number;
	    errors: string[];
	
	    static createFrom(source: any = {}) {
	        return new OperationResult(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.success = source["success"];
	        this.failed = source["failed"];
	        this.errors = source["errors"];
	    }
	}
	export class PhotoInfo {
	    path: string;
	    name: string;
	    iso: number;
	    shutter: string;
	    aperture: string;
	    camera: string;
	    lens: string;
	    focalLength: string;
	    dateTime: string;
	    exposureBias: string;
	    error?: string;
	
	    static createFrom(source: any = {}) {
	        return new PhotoInfo(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.path = source["path"];
	        this.name = source["name"];
	        this.iso = source["iso"];
	        this.shutter = source["shutter"];
	        this.aperture = source["aperture"];
	        this.camera = source["camera"];
	        this.lens = source["lens"];
	        this.focalLength = source["focalLength"];
	        this.dateTime = source["dateTime"];
	        this.exposureBias = source["exposureBias"];
	        this.error = source["error"];
	    }
	}
	export class ProgressState {
	    currentStage: number;
	    furthestStage: number;
	    stages: number[];
	    copySelected: string[];
	    filterSelected: string[];
	    browsePath: string;
	    currentDrive: string;
	    filterUnitIdx: number;
	    filterMemberIdx: number;
	    filteredIds: string[];
	
	    static createFrom(source: any = {}) {
	        return new ProgressState(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.currentStage = source["currentStage"];
	        this.furthestStage = source["furthestStage"];
	        this.stages = source["stages"];
	        this.copySelected = source["copySelected"];
	        this.filterSelected = source["filterSelected"];
	        this.browsePath = source["browsePath"];
	        this.currentDrive = source["currentDrive"];
	        this.filterUnitIdx = source["filterUnitIdx"];
	        this.filterMemberIdx = source["filterMemberIdx"];
	        this.filteredIds = source["filteredIds"];
	    }
	}
	export class Project {
	    name: string;
	    path: string;
	
	    static createFrom(source: any = {}) {
	        return new Project(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.name = source["name"];
	        this.path = source["path"];
	    }
	}
	
	export class renameApplied {
	    oldPath: string;
	    newPath: string;
	
	    static createFrom(source: any = {}) {
	        return new renameApplied(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.oldPath = source["oldPath"];
	        this.newPath = source["newPath"];
	    }
	}
	export class RenameResult {
	    success: number;
	    failed: number;
	    errors: string[];
	    applied: renameApplied[];
	
	    static createFrom(source: any = {}) {
	        return new RenameResult(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.success = source["success"];
	        this.failed = source["failed"];
	        this.errors = source["errors"];
	        this.applied = this.convertValues(source["applied"], renameApplied);
	    }
	
		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}

}

