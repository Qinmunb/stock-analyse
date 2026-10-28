' Hidden launcher for the stock-monitor supervisor.
' Kept in an ASCII path on the host, but the script itself lives in the repo
' so changes are reviewable. Logs still go to %LOCALAPPDATA%\StockMonitor.
Option Explicit
Dim sh, root, node
Set sh = CreateObject("WScript.Shell")
root = sh.ExpandEnvironmentStrings("%STOCK_PROJECT_ROOT%")
If root = "%STOCK_PROJECT_ROOT%" Or root = "" Then
  root = "C:\Users\dell\Desktop\股票监测"
End If
node = sh.ExpandEnvironmentStrings("%STOCK_NODE_BIN%")
If node = "%STOCK_NODE_BIN%" Or node = "" Then
  node = "D:\Environment\nodejs\node.exe"
End If
sh.Run """" & node & """ """ & root & "\ops\stock-supervisor.cjs""", 0, False
