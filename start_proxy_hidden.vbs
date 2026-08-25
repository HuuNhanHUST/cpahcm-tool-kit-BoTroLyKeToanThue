Set WshShell = CreateObject("WScript.Shell")
WshShell.CurrentDirectory = "C:\Users\DELL\Documents\KeToanTuDong"
WshShell.Run "node.exe proxy.js", 0, False
