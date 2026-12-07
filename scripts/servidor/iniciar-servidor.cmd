@echo off
rem Arranca solo el servidor del Panel AMCHAM (sin ventana).
rem Lo usa la tarea programada "PanelAMCHAM Servidor".
set ELECTRON_RUN_AS_NODE=1
"%~dp0..\..\PanelAMCHAM.exe" "%~dp0..\app.asar\src\servicio\arrancar-servidor.js"
