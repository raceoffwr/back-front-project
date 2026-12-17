import {useState, type FormEvent} from 'react'
import {z} from 'zod'

const name=(label:string,limit:number)=>z.string().trim()
  .min(1,'Введите '+label+'.')
  .max(limit,'Допустимо до '+limit+' символов.')
  .refine(text=>!/[\u0000-\u001f\u007f]/.test(text),'Уберите управляющие символы.')

export const companyName=name('название компании',200)
const login=z.string().trim().toLowerCase()
  .min(3,'Введите логин от 3 до 40 символов.')
  .max(40,'Логин может содержать до 40 символов.')
  .regex(/^[a-z0-9][a-z0-9._-]*$/,'Начните с латинской буквы или цифры. Далее можно использовать также точку, дефис и подчёркивание.')
const password=z.string().min(12,'Введите не меньше 12 символов.').max(128,'Допустимо до 128 символов.')
  .refine(text=>Boolean(text.trim()),'Пароль не может состоять только из пробелов.')
export const signIn=z.object({login,password})
export const signUp=signIn.extend({repeat:z.string()})
  .refine(data=>data.password===data.repeat,{path:['repeat'],message:'Пароли не совпадают.'})
export const testAccess=z.object({login,ticket:z.string().trim().regex(/^demo-[a-zA-Z0-9_-]{24}$/,
  'Вставьте тестовый пароль целиком, начиная с demo-.')})
export const invitation=z.object({
  name:name('имя сотрудника',100),login,role:z.enum(['viewer','editor'],{error:'Выберите роль сотрудника.'}),
})

// Keep input values in the form. Only error messages belong in React state.
export function useValidation<T extends z.ZodType>(schema:T) {
  const [errors,setErrors]=useState<Record<string,string>>({})
  function validate(form:HTMLFormElement,focus=true) {
    const result=schema.safeParse(Object.fromEntries(new FormData(form)))
    if (result.success) {
      setErrors({})
      return result.data
    }
    const next:Record<string,string>={}
    for (const issue of result.error.issues) next[String(issue.path[0])]??=issue.message
    setErrors(next)
    if (focus) {
      const field=form.elements.namedItem(Object.keys(next)[0])
      if (field instanceof HTMLElement) field.focus()
    }
  }
  function onInput(event:FormEvent<HTMLFormElement>) {
    if (Object.keys(errors).length) validate(event.currentTarget,false)
  }
  function field(key:string) {
    return {name:key,'aria-invalid':Boolean(errors[key]),'aria-describedby':errors[key]?'error-'+key:undefined}
  }
  function feedback(key:string) {
    return errors[key] && <span className="field-error" id={'error-'+key} role="alert">{errors[key]}</span>
  }
  return {validate,onInput,field,feedback,reset:()=>setErrors({})}
}
