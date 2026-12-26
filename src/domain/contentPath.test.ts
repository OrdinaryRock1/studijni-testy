import { checkRelativeContentPath } from './contentPath';

describe('checkRelativeContentPath', () => {
  it.each([
    ['questions/a.png', 'questions/a.png'],
    ['./questions/a.png', 'questions/a.png'],
    ['a/b/c.webp', 'a/b/c.webp'],
  ])('přijme %s', (input, normalized) => {
    expect(checkRelativeContentPath(input)).toEqual({ ok: true, normalized });
  });

  it.each([
    ['../secret.png', 'předchozí adresář'],
    ['questions/../../x.png', 'zanořené ..'],
    ['questions/./a.png', 'tečkový segment'],
    ['%2e%2e/x.png', 'kódované ..'],
    ['questions/%2e%2e/x.png', 'kódované .. uvnitř'],
    ['//evil.example/x.png', 'protokolově relativní URL'],
    ['/abs/x.png', 'absolutní cesta'],
    ['https://evil.example/x.png', 'https'],
    ['data:image/png;base64,AAAA', 'data URL'],
    ['javascript:alert(1)', 'javascript'],
    ['questions\\a.png', 'zpětné lomítko'],
    ['questions/a.png?x=1', 'dotaz'],
    ['questions/a.png#frag', 'fragment'],
    ['questions//a.png', 'prázdný segment'],
    ['questions/a\u0000.png', 'řídicí znak'],
    ['', 'prázdná'],
  ])('odmítne %j (%s)', (input) => {
    expect(checkRelativeContentPath(input).ok).toBe(false);
  });

  it('odmítne ne-řetězce', () => {
    expect(checkRelativeContentPath(42).ok).toBe(false);
    expect(checkRelativeContentPath(null).ok).toBe(false);
  });
});
