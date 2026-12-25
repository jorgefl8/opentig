; Written only by NSIS, never by a ZIP/directory build or the running app.
!macro customInstall
  WriteRegStr HKCU "Software\OpenTig" "InstallLocation" "$INSTDIR"
!macroend

!macro customUnInstall
  ; An update runs the previous uninstaller too, and keeps this choice.
  ${ifNot} ${isUpdated}
    DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "OpenTig"
    DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run" "OpenTig"
  ${endIf}
  ReadRegStr $0 HKCU "Software\OpenTig" "InstallLocation"
  ${If} $0 == $INSTDIR
    DeleteRegValue HKCU "Software\OpenTig" "InstallLocation"
    DeleteRegKey /ifempty HKCU "Software\OpenTig"
  ${EndIf}
!macroend
