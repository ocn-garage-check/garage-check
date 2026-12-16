// Configuração do acesso à aba Dado Check.
//
// 1. googleClientId: o "ID do cliente OAuth" criado no Google Cloud Console
//    (tipo "Aplicativo da Web", com o endereço do site em "Origens JavaScript autorizadas").
//    Não é segredo: pode ficar no código.
// 2. Quem pode entrar: um domínio de e-mail corporativo (recomendado) e/ou uma lista de e-mails.
//    Com as duas listas vazias, ninguém entra.
//
// A demonstração com dados fictícios funciona sem login.
export const DADO_CONFIG = {
  googleClientId: "",
  dominiosPermitidos: [],      // ex.: ["ocnbrasil.com.br"]
  emailsPermitidos: [],        // ex.: ["fulano@gmail.com"]
};
