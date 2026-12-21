#include <windows.h>
#include <shobjidl.h>
#include <shlwapi.h>
#include <wrl.h>
#include <strsafe.h>
using namespace Microsoft::WRL;
using Classic = RuntimeClassFlags<ClassicCom>;
constexpr GUID rootId{0x3e16752b,0xa1e0,0x4d89,{0xa9,0xd7,0x98,0x6d,0xa6,0x0d,0xd7,0x30}};
static HMODULE module;
static long objects;
struct Counted {
    Counted(){ InterlockedIncrement(&objects); }
    ~Counted(){ InterlockedDecrement(&objects); }
};
static HRESULT executable(wchar_t (&path)[MAX_PATH]) {
    DWORD n = GetModuleFileNameW(module,path,MAX_PATH);
    if(!n || n>=MAX_PATH || !PathRemoveFileSpecW(path))
        return HRESULT_FROM_WIN32(ERROR_BAD_PATHNAME);
    if(!PathAppendW(path,L"Aura.exe"))
        return HRESULT_FROM_WIN32(ERROR_BAD_PATHNAME);
    return S_OK;
}
static bool enabled() {
    HKEY key{};
    if(RegOpenKeyExW(HKEY_CURRENT_USER,L"Software\\Classes\\Directory\\Background\\shell\\AuraFolders",0,KEY_READ,&key)!=ERROR_SUCCESS)
        return false;
    RegCloseKey(key);
    return true;
}
struct Commands final : RuntimeClass<Classic,IEnumExplorerCommand>, Counted {
    ULONG current = 1;
    HRESULT STDMETHODCALLTYPE Next(ULONG count,IExplorerCommand **out,ULONG *fetched) override;
    HRESULT STDMETHODCALLTYPE Skip(ULONG n) override {
        if(n>19-current){current=19;return S_FALSE;}
        current+=n;return S_OK;
    }
    HRESULT STDMETHODCALLTYPE Reset() override { current=1;return S_OK; }
    HRESULT STDMETHODCALLTYPE Clone(IEnumExplorerCommand **out) override {
        auto copy=Make<Commands>();
        if(!copy)return E_OUTOFMEMORY;
        copy->current=current;return copy.CopyTo(out);
    }
};
struct Command final : RuntimeClass<Classic,IExplorerCommand>, Counted {
    ULONG id=0;
    HRESULT STDMETHODCALLTYPE GetTitle(IShellItemArray*,LPWSTR *s) override {
        static const wchar_t* labels[]={L"Aura",L"新建大文件夹 (2×2)",L"新建小文件夹 (1×1)",L"添加独立图标…",L"新建文件柜",L"添加桌面文件",L"添加小组件…",L"新建天气时钟",L"新建日历",L"新建待办",L"新建备忘录",L"新建控制中心",L"新建邮箱收件箱",L"全局搜索",L"通知中心",L"智能文件管理",L"切换布局…",L"使用引导",L"设置…"};
        return SHStrDupW(labels[id],s);
    }
    HRESULT STDMETHODCALLTYPE GetIcon(IShellItemArray*,LPWSTR *s) override {
        *s=nullptr;
        wchar_t path[MAX_PATH]{},icon[MAX_PATH+8]{};
        if(FAILED(executable(path)))return E_FAIL;
        StringCchPrintfW(icon,ARRAYSIZE(icon),L"%s,0",path);
        return SHStrDupW(icon,s);
    }
    HRESULT STDMETHODCALLTYPE GetToolTip(IShellItemArray*,LPWSTR *s) override { *s=nullptr;return E_NOTIMPL; }
    HRESULT STDMETHODCALLTYPE GetCanonicalName(GUID *g) override { *g=rootId;g->Data4[7]+=static_cast<BYTE>(id);return S_OK; }
    HRESULT STDMETHODCALLTYPE GetState(IShellItemArray*,BOOL,EXPCMDSTATE *state) override {
        *state=enabled()?ECS_ENABLED:ECS_HIDDEN;return S_OK;
    }
    HRESULT STDMETHODCALLTYPE Invoke(IShellItemArray*,IBindCtx*) override {
        if(!id || !enabled())return E_ACCESSDENIED;
        static const wchar_t* args[]={L"",L"--action=new-large",L"--action=new-small",L"--action=new-desktop-icon",L"--action=new-file-cabinet",L"--action=new-desktop-files",L"--action=open-widget-gallery",L"--action=new-weather-clock",L"--action=new-calendar",L"--action=new-todo",L"--action=new-memo",L"--action=new-control-center",L"--action=new-mail",L"--action=open-search",L"--action=open-inbox",L"--action=open-files",L"--action=open-layouts",L"--action=open-guide",L"--action=open-settings"};
        wchar_t path[MAX_PATH]{},line[MAX_PATH+64]{};
        if(FAILED(executable(path)))return E_FAIL;
        StringCchPrintfW(line,ARRAYSIZE(line),L"\"%s\" %s",path,args[id]);
        STARTUPINFOW start{sizeof(start)};PROCESS_INFORMATION pi{};
        if(!CreateProcessW(path,line,nullptr,nullptr,FALSE,0,nullptr,nullptr,&start,&pi))return HRESULT_FROM_WIN32(GetLastError());
        CloseHandle(pi.hThread);CloseHandle(pi.hProcess);return S_OK;
    }
    HRESULT STDMETHODCALLTYPE GetFlags(EXPCMDFLAGS *f) override { *f=id?ECF_DEFAULT:ECF_HASSUBCOMMANDS;return S_OK; }
    HRESULT STDMETHODCALLTYPE EnumSubCommands(IEnumExplorerCommand **out) override {
        *out=nullptr;if(id)return E_NOTIMPL;
        auto list=Make<Commands>();return list?list.CopyTo(out):E_OUTOFMEMORY;
    }
};
HRESULT Commands::Next(ULONG count,IExplorerCommand **out,ULONG *fetched) {
    if(!out || (!fetched && count!=1))return E_POINTER;
    ULONG n=0;
    while(n<count && current<19){
        auto cmd=Make<Command>();
        if(!cmd){while(n)out[--n]->Release();return E_OUTOFMEMORY;}
        cmd->id=current++;out[n++]=cmd.Detach();
    }
    if(fetched)*fetched=n;
    return n==count?S_OK:S_FALSE;
}
struct Factory final : RuntimeClass<Classic,IClassFactory>, Counted {
    HRESULT STDMETHODCALLTYPE CreateInstance(IUnknown *outer,REFIID iid,void **out) override {
        *out=nullptr;if(outer)return CLASS_E_NOAGGREGATION;
        auto cmd=Make<Command>();return cmd?cmd->QueryInterface(iid,out):E_OUTOFMEMORY;
    }
    HRESULT STDMETHODCALLTYPE LockServer(BOOL lock) override {
        if(lock)InterlockedIncrement(&objects);else InterlockedDecrement(&objects);
        return S_OK;
    }
};
BOOL WINAPI DllMain(HINSTANCE instance,DWORD reason,void*) {
    if(reason==DLL_PROCESS_ATTACH)module=instance;
    return TRUE;
}
STDAPI DllGetClassObject(REFCLSID clsid,REFIID iid,void **out) {
    *out=nullptr;if(clsid!=rootId)return CLASS_E_CLASSNOTAVAILABLE;
    auto factory=Make<Factory>();return factory?factory->QueryInterface(iid,out):E_OUTOFMEMORY;
}
STDAPI DllCanUnloadNow() {
    return InterlockedCompareExchange(&objects,0,0)?S_FALSE:S_OK;
}

