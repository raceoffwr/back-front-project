import {test, expect} from '@playwright/test'
import {readFile} from 'node:fs/promises'

// Use an operator-supplied file, never include the ticket in a URL or test output.
test.skip(!process.env.CRONA_REVIEW_NOTE, 'Requires a separate campus test account')
test.use({trace:'off',screenshot:'off',video:'off'})

test('Тестовый вход, отчёты и выход без доступа к личным кабинетам',async ({page})=>{
  test.setTimeout(90000)
  const note = await readFile(process.env.CRONA_REVIEW_NOTE!,'utf8')
  const address = note.match(/http:\/\/[^\s]+\/review/)?.[0]
  if (!address || address!==new URL('/review',process.env.CRONA_TEST_URL).href)
    throw Error('Адрес в файле не совпадает с тестируемым сайтом.')
  const login = note.match(/^Логин — (\S+)$/m)?.[1]
  const password = note.match(/^Тестовый пароль — (\S+)$/m)?.[1]
  if (!login || !password) throw Error('Тестовый пропуск не найден.')
  const paths:string[]=[]
  page.on('request',req=>{
    const url=new URL(req.url())
    if(url.pathname.startsWith('/api/')) paths.push(url.pathname)
  })
  await page.goto('/review')
  await expect(page.getByRole('heading',{name:'Тестовый вход'})).toBeVisible()
  await expect(page.getByText('Зарегистрироваться')).toHaveCount(0)
  await page.getByLabel('Логин').fill(login)
  const button=page.getByRole('button',{name:'Войти',exact:true})
  const ticket=page.getByLabel('Тестовый пароль')
  await ticket.fill('demo-'+'0'.repeat(24))
  await button.click()
  await expect(page.getByRole('alert')).toContainText('Неверный логин')
  await ticket.fill(password)
  await button.click()
  await expect(page.locator('.report-stats')).toContainText('166',{timeout:15000})
  await expect(page.getByText('Наблюдатель',{exact:true})).toBeVisible()
  await expect(page.getByRole('button',{name:/Сотрудники|Импорт данных|Чеки и смены/})).toHaveCount(0)
  for (const [tab,text] of [['Меню','Латте'],['Обслуживание','На что обратить внимание'],['Нагрузка','Человеко-часы'],['План смены','План по часам'],['Проверка смен','Как менялось ожидание в очереди'],['Закупки','Молоко'],['Показатели','Выше нормы']]){
    await page.getByRole('button',{name:tab,exact:true}).click()
    await expect(page.getByText(text,{exact:true})).toBeVisible()
  }
  await page.reload()
  await expect(page.locator('.report-stats')).toContainText('166')
  await page.setViewportSize({width:375,height:812})
  for (const day of [6,8]) {
    await page.getByRole('button',{name:day+' дек'}).click()
    await expect(page.locator('.report-stats')).toBeVisible()
    await expect(page.locator('.report-stats')).not.toContainText('166')
  }
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(375)
  await page.getByRole('link',{name:'Все компании'}).click()
  await expect(page.getByRole('link',{name:/Открыть отчёты компании/})).toHaveCount(1)
  await expect(page.getByLabel('Название компании')).toHaveCount(0)
  await page.getByRole('button',{name:'Выйти'}).click()
  await expect(page.getByRole('heading',{name:'Тестовый вход'})).toBeVisible()
  await page.reload()
  await expect(page.getByRole('button',{name:'Войти',exact:true})).toBeEnabled()
  expect(paths.every(path=>path.startsWith('/api/review/'))).toBe(true)
})
