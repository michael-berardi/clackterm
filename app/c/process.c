/* SPDX-License-Identifier: Apache-2.0
 * What the system knows about a running process: its folder and its name. Empty when it is gone. */
#include "clack_rt.h"
#ifdef __APPLE__
#include <libproc.h>

ClackString clackterm_process_cwd(int64_t pid) {
    struct proc_vnodepathinfo info;
    int n = pid > 0 ? proc_pidinfo((int)pid, PROC_PIDVNODEPATHINFO, 0, &info, sizeof info) : 0;
    return n == (int)sizeof info ? clack_str_from_cstr(info.pvi_cdir.vip_path) : clack_str_new();
}

ClackString clackterm_process_name(int64_t pid) {
    char name[2 * MAXCOMLEN + 1] = "";
    return pid > 0 && proc_name((int)pid, name, sizeof name) > 0 ? clack_str_from_cstr(name) : clack_str_new();
}
#else
#include <limits.h>
#include <stdio.h>
#include <string.h>
#include <unistd.h>

ClackString clackterm_process_cwd(int64_t pid) {
    char link[64], path[PATH_MAX];
    snprintf(link, sizeof link, "/proc/%lld/cwd", (long long)pid);
    ssize_t n = readlink(link, path, sizeof path - 1);
    if (n < 0) return clack_str_new();
    path[n] = 0;
    return clack_str_from_cstr(path);
}

ClackString clackterm_process_name(int64_t pid) {
    char file[64], name[256] = "";
    snprintf(file, sizeof file, "/proc/%lld/comm", (long long)pid);
    FILE *f = fopen(file, "r");
    if (!f) return clack_str_new();
    if (fgets(name, sizeof name, f)) name[strcspn(name, "\n")] = 0;
    fclose(f);
    return clack_str_from_cstr(name);
}
#endif
