!macro customInstall
  CreateShortCut "$SMPROGRAMS\UAV Forge Host.lnk" "$INSTDIR\UAV Forge PDM.exe" "--host"
!macroend
!macro customUnInstall
  Delete "$SMPROGRAMS\UAV Forge Host.lnk"
!macroend
