// Configuração do acesso (login Google via Firebase) do OCN Check (aba Endereço) e da Administração.
//
// firebase: o bloco "firebaseConfig" do app da Web no Firebase (Configurações do projeto → Seus apps).
//           Não é segredo: quem protege os dados são as regras em firestore.rules.
// dominios: só e-mails destes domínios conseguem entrar (as regras repetem esta trava no servidor).
// dono:     o primeiro gerente; é gerente sempre e não pode ser removido por outros.
// registrarLaudos: true para registrar também cada laudo gerado (contrato e veredito, sem localização).
//
// Sem "firebase" preenchido, a aba Endereço oferece só a demonstração.
export const ACESSO = {
  firebase: {
    apiKey: "AIzaSyB-eb0yJmOp9DptNOJW2P1o4QAzRj0Gsmc",
    authDomain: "garage-check-ocn.firebaseapp.com",
    projectId: "garage-check-ocn",
    storageBucket: "garage-check-ocn.firebasestorage.app",
    messagingSenderId: "1030433839328",
    appId: "1:1030433839328:web:52768de07396a5cbb99885",
  },
  dominios: ["onecarnow.com"],
  dono: "andre.germano@onecarnow.com",
  registrarLaudos: false,
};
