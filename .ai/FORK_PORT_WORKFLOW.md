# Workflow: подливание изменений форка поверх официального ядра

Этот репозиторий — форк `get-bb/bb` (см. `origin` → `tikhomirov/bb`, `upstream` → `get-bb/bb`).
Ветка `thread-project-transfer-port` содержит ваши правки (перенос тредов между проектами с 드래г-н-дропом), наложенные поверх официального коммита `eb6e4d0c40` (v0.52.0).

## Цель

При выходе нового официального релиза ядра (`upstream/main`) иметь возможность быстро перенести ваши изменения на новую версию — ideally одной командой `git cherry-pick` или `git rebase`.

## Структура веток

| Ветка | Назначение |
|-------|------------|
| `main` | Официальное ядро (`upstream/main`, синхронизировано с `origin/main`) |
| `thread-project-transfer-port` | Ваши правки, наложенные поверх `main` |
| `thread-project-transfer` (origin) | Исходная ветка с вашими правками (история autora) |

## Как подливать новую версию ядра

### Способ 1: cherry-pick (рекомендуется, если правок мало)

Когда выходит новый коммит ядра `upstream/main`:

```bash
# 1. Синхронизируем main с upstream
git checkout main
git fetch upstream
git merge upstream/main

# 2. Переходим в ветку с вашими правками
git checkout thread-project-transfer-port

# 3. Накладываем ваш коммит поверх нового main
git cherry-pick dca789b713
```

Если cherry-pick пройдёт без конфликтов — готово, можно собирать и выпускать.

### Способ 2: rebase (если правок много или история важна)

```bash
git checkout main
git fetch upstream
git merge upstream/main

git checkout thread-project-transfer-port
git rebase main
```

При конфликтах во время rebase — risolviте их в каждом конфликтном коммите, затем `git rebase --continue`.

## Что делать при конфликте

Если изменения из вашего коммента пересекаются с изменениями в новом ядре:

```bash
# Посмотреть конфликтующие файлы
git status

# Исправить конфликты в файлах, затем
git add <исправленные файлы>
git cherry-pick --continue   # или git rebase --continue
```

Ключевые файлы ваших правок (сначала проверяйте их при конфликтах):

- `packages/db/src/data/threads.ts` — `projectId` в `UpdateThreadInput` и логика перемещения с потомками
- `packages/domain/src/change-kinds.ts` — `"project-changed"` в `THREAD_CHANGE_KINDS`
- `packages/sdk/src/areas/threads.ts` — `projectId` в `updateJson`
- `packages/server-contract/src/api/threads.ts` — `projectId` в схеме обновления треда
- `apps/server/src/routes/threads/base.ts` — `requirePublicProject` + `projectId` в метаданных
- `apps/cli/src/commands/thread/actions.ts` — флаг `--project`
- `plugins/thread-list/app/dnd/useSectionThreadDnd.ts` — drag-and-drop между проектами
- `plugins/thread-list/app/rows/moveThreadAction.ts` — действие "Move to project"
- `plugins/thread-list/app.tsx` — регистрация `moveThreadProjectAction`

## Сборка и выпуск после подливания

```bash
# Из корня репозитория
cd /home/alex/Projects/bb

# 1. Собрать bb-app (и все зависимости)
pnpm exec turbo run build --filter=bb-app --output-logs=new-only

# 2. Перепаковать десктоп-приложение для Linux
cd apps/desktop
pnpm run desktop:build:linux

# 3. Ярлык уже указывает на release/linux-unpacked/bb,
#    запуск из главного меню откроет новую версию
```

Ярлык: `/home/alex/.local/share/applications/dev.bb.desktop`
```
Exec=/home/alex/Projects/bb/apps/desktop/release/linux-unpacked/bb --no-sandbox %U
```

## Проверка перед выпуском

После сборки убедитесь, что в пакете появился `dist/bb-app.js`:

```bash
ls apps/desktop/release/linux-unpacked/resources/app.asar.unpacked/node_modules/bb-app/dist/bb-app.js
```

И что запуск проходит без `ERR_MODULE_NOT_FOUND`:

```bash
cd apps/desktop
nohup node scripts/run-packaged-app.mjs > /tmp/bb-launch.log 2>&1 &
tail -20 /tmp/bb-launch.log
```

## Откат

Если новая версия ядра ломает ваши правки:

```bash
git checkout thread-project-transfer-port
git reset --hard dca789b713   # вернуться к последней известной рабочей версии
```

Или откатить только ядро: `git checkout main && git reset --hard <старый коммит upstream>`.