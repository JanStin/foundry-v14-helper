param(
  [string]$ModulesDirectory = 'E:\foundryvtt_games\Data\modules',
  [switch]$ReplaceWrongLink
)
$ErrorActionPreference = 'Stop'
$projectDirectory = Split-Path -Parent $PSScriptRoot
$moduleTarget = (Resolve-Path -LiteralPath $projectDirectory).Path
if (-not (Test-Path -LiteralPath (Join-Path $moduleTarget 'module.json'))) {
  throw 'Сначала выполните npm.cmd run build.'
}
$manifest = Get-Content -LiteralPath (Join-Path $moduleTarget 'module.json') -Raw -Encoding UTF8 | ConvertFrom-Json
if ($manifest.id -ne 'foundry-v14-helper') {
  throw 'Идентификатор сборки должен быть foundry-v14-helper. Повторите npm.cmd run build.'
}
if (-not (Test-Path -LiteralPath (Join-Path $moduleTarget 'scripts\module.js'))) {
  throw 'В scripts отсутствует module.js. Повторите npm.cmd run build.'
}
$modulesRoot = (Resolve-Path -LiteralPath $ModulesDirectory).Path
$moduleLink = Join-Path $modulesRoot 'foundry-v14-helper'
$legacyLink = Join-Path $modulesRoot (Split-Path -Leaf $projectDirectory)
$legacyItem = Get-Item -LiteralPath $legacyLink -Force -ErrorAction SilentlyContinue
if ($legacyItem -and $legacyItem.LinkType -notin @('SymbolicLink', 'Junction')) {
  throw "Отказ от замены каталога: $legacyLink. Ожидается ссылка с именем foundry-v14-helper."
}
$wrongLinks = @(Get-ChildItem -LiteralPath $modulesRoot -Force | Where-Object {
  $_.Name -ne 'foundry-v14-helper' -and $_.LinkType -in @('SymbolicLink', 'Junction') -and $_.Target -contains $projectDirectory
})
if ($wrongLinks.Count -gt 1) {
  throw 'Найдено несколько ссылок на проект. Согласуйте устранение дубликатов вручную.'
}
if ($wrongLinks.Count -eq 1) {
  if (-not $ReplaceWrongLink) {
    throw "Неверное имя ссылки: $($wrongLinks[0].FullName). Ожидается foundry-v14-helper. Для переименования укажите -ReplaceWrongLink."
  }
  if (Get-Item -LiteralPath $moduleLink -Force -ErrorAction SilentlyContinue) {
    throw 'Правильное имя уже занято. Автоматическое удаление ссылок запрещено.'
  }
  # Меняем только имя записи ссылки, сохраняя саму ссылку и весь каталог проекта.
  Rename-Item -LiteralPath $wrongLinks[0].FullName -NewName 'foundry-v14-helper'
  Write-Output "Ссылка переименована: $moduleLink -> $moduleTarget"
  exit 0
}
$existing = Get-Item -LiteralPath $moduleLink -Force -ErrorAction SilentlyContinue
if ($existing) {
  if ($existing.LinkType -in @('SymbolicLink', 'Junction') -and $existing.Target -contains $moduleTarget) {
    Write-Output "Ссылка уже настроена: $moduleLink -> $moduleTarget"
  } else {
    throw "Путь уже существует; автоматическая замена запрещена: $moduleLink"
  }
} else {
  # Сначала создаём рабочую ссылку; при ошибке старая установка остаётся на месте.
  New-Item -ItemType SymbolicLink -Path $moduleLink -Target $moduleTarget
}
