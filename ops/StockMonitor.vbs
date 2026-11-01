' Hidden launcher for the stock-monitor supervisor.
' Kept in an ASCII path on the host, but the script itself lives in the repo
' so changes are reviewable. Logs still go to %LOCALAPPDATA%\StockMonitor.
Option Explicit
Dim sh, root, node, py
Set sh = CreateObject("WScript.Shell")
root = sh.ExpandEnvironmentStrings("%STOCK_PROJECT_ROOT%")
If root = "%STOCK_PROJECT_ROOT%" Or root = "" Then
  root = "C:\Users\dell\Desktop\股票监测"
End If
node = sh.ExpandEnvironmentStrings("%STOCK_NODE_BIN%")
If node = "%STOCK_NODE_BIN%" Or node = "" Then
  node = "D:\Environment\nodejs\node.exe"
End If
py = sh.ExpandEnvironmentStrings("%STOCK_PYTHON_BIN%")
If py = "%STOCK_PYTHON_BIN%" Or py = "" Then
  py = "C:\Users\dell\AppData\Local\Programs\Python\Python310\python.exe"
End If
sh.Environment("Process")("STOCK_PYTHON_BIN") = py
sh.Environment("Process")("STOCK_NODE_BIN") = node
sh.Environment("Process")("STOCK_PROJECT_ROOT") = root
sh.Run """" & node & """ """ & root & "\ops\stock-supervisor.cjs""", 0, False
