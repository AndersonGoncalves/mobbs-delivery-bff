import { canonicalSignupPhone, signupPhoneVariants } from './signup-phone';

describe('signupPhoneVariants (specs/0361 REQ-7)', () => {
  it('celular: com e sem 55, com e sem o nono dígito', () => {
    expect(signupPhoneVariants('5511999999999').sort()).toEqual(['11999999999', '1199999999', '5511999999999', '551199999999'].sort());
  });

  it('número sem o nono dígito gera a variante com ele', () => {
    expect(signupPhoneVariants('558586404604')).toEqual(expect.arrayContaining(['5585986404604', '85986404604', '558586404604', '8586404604']));
  });
});

describe('canonicalSignupPhone (specs/0361 REQ-9)', () => {
  it('ignora 55 e nono dígito', () => {
    expect(canonicalSignupPhone('5511999998888')).toBe(canonicalSignupPhone('1199998888'));
    expect(canonicalSignupPhone('(11) 99999-8888')).toBe('551199998888');
  });

  it('vazio ou curto → ""', () => {
    expect(canonicalSignupPhone(undefined)).toBe('');
    expect(canonicalSignupPhone('12345')).toBe('');
  });
});
