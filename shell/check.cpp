#include <windows.h>
#include <shobjidl.h>
#include <wrl.h>
#include <cstdio>
using Microsoft::WRL::ComPtr;
#define CHECK(call) do {HRESULT hr=(call);if(FAILED(hr)){printf("%s failed %08lx\n",#call,hr);return 1;}}while(0)
int wmain(){
    CHECK(CoInitializeEx(nullptr,COINIT_APARTMENTTHREADED));
    CLSID clsid{};
    CHECK(CLSIDFromString(L"{3E16752B-A1E0-4D89-A9D7-986DA60DD730}",&clsid));
    ComPtr<IExplorerCommand> root;
    CHECK(CoCreateInstance(clsid,nullptr,CLSCTX_LOCAL_SERVER,IID_PPV_ARGS(&root)));
    EXPCMDSTATE state;
    CHECK(root->GetState(nullptr,FALSE,&state));
    printf("state=%lu\n",state);
    LPWSTR icon=nullptr;
    CHECK(root->GetIcon(nullptr,&icon));
    printf("icon=%ls\n",icon);
    CoTaskMemFree(icon);
    ComPtr<IEnumExplorerCommand> commands;
    CHECK(root->EnumSubCommands(&commands));
    int count=0;
    ComPtr<IExplorerCommand> item;
    while(commands->Next(1,&item,nullptr)==S_OK) {
        LPWSTR title=nullptr;
        CHECK(item->GetTitle(nullptr,&title));
        wprintf(L"  [%d] %ls\n",count+1,title);
        CoTaskMemFree(title);
        count++;
    }
    printf("commands=%d\n",count);
    return count==17 && state==ECS_ENABLED ? 0 : 1;
}
